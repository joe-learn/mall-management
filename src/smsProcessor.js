import { supabase } from './supabase'

// ============================================================
// SMS Processor — Classify, Match & Update
// ============================================================
// This module handles all SMS business logic:
//   1. Classify SMS by type (transfer, balance, cashback)
//   2. Match transfer SMS to pending transfers
//   3. Update wallet balances
//   4. Write audit logs
//
// RULE: SMS never creates a transfer. It only confirms existing ones.
// ============================================================

// --- Arabic ↔ Western digit normalization ---
function normalizeDigits(str) {
  if (!str) return ''
  return str.replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
}

// --- Extract amount from SMS body ---
function extractAmount(body) {
  const normalized = normalizeDigits(body)
  // Match "EGP 10.5" or "10.5 جنيه" or "١٠ ج.م" etc.
  const pattern = /(?:EGP|egp|ج\.?م|جنيه|LE|le)\s*([0-9]+(?:[.,][0-9]+)?)|([0-9]+(?:[.,][0-9]+)?)\s*(?:EGP|egp|ج\.?م|جنيه|LE|le)/i
  const match = normalized.match(pattern)
  if (!match) return null
  const raw = (match[1] || match[2]).replace(',', '.')
  const amount = parseFloat(raw)
  return amount > 0 ? amount : null
}

// --- Extract service fee from SMS body ---
function extractServiceFee(body) {
  const normalized = normalizeDigits(body)
  const pattern = /(?:مصاريف الخدمة|رسوم الخدمة)\s*([0-9]+(?:[.,][0-9]+)?)/i
  const match = normalized.match(pattern)
  if (!match) return 0
  const raw = match[1].replace(',', '.')
  return parseFloat(raw) || 0
}

// --- Extract phone number from SMS body ---
function extractPhone(body) {
  const normalized = normalizeDigits(body)
  const match = normalized.match(/(01[0-9]{9})/)
  return match ? match[1] : null
}

// --- Extract transaction reference from SMS body ---
function extractTransactionRef(body) {
  const normalized = normalizeDigits(body)
  // Common patterns: "رقم العملية: 12345", "TXN 12345", "Ref: ABC123"
  const patterns = [
    /(?:رقم العملية|رقم المرجع|TXN|Ref|Transaction|Reference)[\s:]*([A-Za-z0-9]+)/i,
    /(?:رقم)\s*[:]\s*([0-9]+)/,
  ]
  for (const p of patterns) {
    const match = normalized.match(p)
    if (match) return match[1]
  }
  return null
}

// --- Detect network from sender string ---
function detectNetwork(sender) {
  if (!sender) return null
  const s = normalizeDigits(sender).toLowerCase()
  if (s.includes('vodafone') || s.includes('vf') || s.includes('فودافون')) return 'vodafone'
  if (s.includes('etisalat') || s.includes('e&') || s.includes('اتصالات') || s.includes('eand')) return 'etisalat'
  if (s.includes('orange') || s.includes('أورنج') || s.includes('اورنج')) return 'orange'
  if (s.includes('we') || s.includes('telecom') || s.includes('المصرية')) return 'we'
  return null
}

// --- SECURITY: Check if SMS sender is a trusted carrier gateway ---
// Personal phone numbers (all digits, 10-15 chars) are NOT trusted.
// Only official carrier alphanumeric sender IDs are trusted.
function isTrustedSender(sender) {
  if (!sender) return false
  const s = normalizeDigits(sender).toLowerCase().trim()

  // If sender is a numeric phone number, it's a personal phone — never trust
  if (/^\+?[0-9]{10,15}$/.test(s)) return false

  // Known trusted carrier sender IDs
  const trustedIds = [
    'vodafonecash', 'vf-cash', 'vfcash', 'vodafone cash', 'vodafone',
    'etisalatcash', 'etisalat', 'e&cash', 'eandcash',
    'orangecash', 'orange cash', 'orange',
    'wepay', 'we pay', 'we cash', 'wecash',
    'فودافون كاش', 'فودافون',
    'اتصالات كاش', 'اتصالات',
    'أورنج كاش', 'اورنج كاش', 'أورنج', 'اورنج',
    'وي كاش', 'المصرية للاتصالات',
  ]
  return trustedIds.some(id => s.includes(id))
}

// --- Classify SMS body into a category ---
function classifySms(body) {
  if (!body) return 'unknown'
  const lower = body.toLowerCase()
  const arabic = body

  // Transfer sent keywords — check FIRST (these messages also contain balance info)
  const sentKeywords = [
    'تم تحويل', 'تم ارسال', 'تم إرسال', 'تم الارسال', 'تم الإرسال',
    'sent', 'transferred', 'تحويل مبلغ',
    'تم خصم', 'تم سحب', 'مصاريف الخدمة',
  ]
  for (const kw of sentKeywords) {
    if (lower.includes(kw) || arabic.includes(kw)) return 'transfer_sent'
  }

  // Transfer received keywords — check SECOND (these also contain balance info)
  const receivedKeywords = [
    'تم استلام', 'تم اضافة', 'تم إضافة', 'تم الاستلام',
    'received', 'added', 'ايداع', 'إيداع',
    'الى محفظتك', 'إلى محفظتك', 'تم استقبال',
  ]
  for (const kw of receivedKeywords) {
    if (lower.includes(kw) || arabic.includes(kw)) return 'transfer_received'
  }

  // Balance keywords — only pure balance inquiry messages reach here
  const balanceKeywords = [
    'رصيدك', 'رصيد محفظتك', 'المتاح', 'الرصيد الحالي',
    'remaining', 'balance', 'available balance', 'current balance',
    'رصيدك الحالي', 'الرصيد المتاح',
  ]
  for (const kw of balanceKeywords) {
    if (lower.includes(kw) || arabic.includes(kw)) return 'balance'
  }

  // Cashback keywords
  const cashbackKeywords = [
    'كاش باك', 'cashback', 'cash back', 'مكافأة', 'مكافاة',
    'bonus', 'reward', 'هدية', 'عرض',
  ]
  for (const kw of cashbackKeywords) {
    if (lower.includes(kw) || arabic.includes(kw)) return 'cashback'
  }

  return 'unknown'
}

// --- Write audit log entry ---
async function logEvent({ eventType, shiftId = null, smsId = null, transferId = null, simNumber = null, description = '', metadata = null }) {
  try {
    await supabase.from('system_logs').insert({
      event_type: eventType,
      shift_id: shiftId,
      sms_id: smsId,
      transfer_id: transferId,
      sim_number: simNumber,
      description,
      metadata: metadata || undefined,
    })
  } catch (err) {
    console.error('[smsProcessor] Failed to write system_log:', err)
  }
}

// --- Write wallet balance log entry ---
async function logBalanceChange({ shiftId, simNumber, changeType, amount, balanceBefore, balanceAfter, smsId = null, transferId = null }) {
  try {
    await supabase.from('wallet_balance_log').insert({
      shift_id: shiftId,
      sim_number: simNumber,
      change_type: changeType,
      amount,
      balance_before: balanceBefore,
      balance_after: balanceAfter,
      source_sms_id: smsId,
      source_transfer_id: transferId,
    })
  } catch (err) {
    console.error('[smsProcessor] Failed to write wallet_balance_log:', err)
  }
}

// --- Match a transfer SMS to a pending transfer ---
// Returns: { match: 'single'|'ambiguous'|'none', transfer: object|null, transfers: array }
async function matchTransfer({ shiftId, simNumber, amount, phoneHint, transactionRef, walletIndex }) {
  // Find all pending transfers for this shift
  let query = supabase
    .from('transfers')
    .select('*')
    .eq('shift_id', shiftId)
    .eq('status', 'pending')

  // Note: We no longer strictly filter by wallet_index here to avoid bugs where
  // Android misreports the SIM slot. Instead, we add a bonus to the score below.

  const { data: pending, error } = await query.order('created_at', { ascending: true })

  if (error || !pending || pending.length === 0) {
    return { match: 'none', transfer: null, transfers: [] }
  }

  // Score each pending transfer
  const candidates = []
  const now = Date.now()
  const TIME_WINDOW_MS = 15 * 60 * 1000 // 15 minutes

  for (const t of pending) {
    let score = 0
    const createdAt = new Date(t.created_at).getTime()
    const timeDiff = now - createdAt

    // Amount must match exactly
    if (Math.abs(t.amount - amount) > 0.01) continue

    // Phone must match exactly (strict validation required)
    if (!phoneHint || !t.to_number) continue
    const normalizedTo = normalizeDigits(t.to_number).replace(/\s/g, '')
    const normalizedHint = phoneHint.replace(/\s/g, '')
    
    if (normalizedTo !== normalizedHint && !normalizedTo.endsWith(normalizedHint) && !normalizedHint.endsWith(normalizedTo)) {
      continue // Phone mismatch, do not approve
    }

    score += 20 // base score for required match

    // Wallet match bonus
    if (walletIndex != null && t.wallet_index === walletIndex) {
      score += 5
    }

    // Time window bonus
    if (timeDiff <= TIME_WINDOW_MS) {
      score += 5
    } else if (timeDiff <= 30 * 60 * 1000) {
      score += 2 // wider window, lower confidence
    } else {
      continue // too old, skip
    }

    // Transaction ref match
    if (transactionRef && t.transaction_ref) {
      if (t.transaction_ref === transactionRef) {
        score += 15
      }
    }

    candidates.push({ transfer: t, score })
  }

  if (candidates.length === 0) {
    return { match: 'none', transfer: null, transfers: [] }
  }

  // Sort by score descending
  candidates.sort((a, b) => b.score - a.score)

  // Check for ambiguity: if top 2 have same score, it's ambiguous
  if (candidates.length >= 2 && candidates[0].score === candidates[1].score) {
    return {
      match: 'ambiguous',
      transfer: null,
      transfers: candidates.map(c => c.transfer),
    }
  }

  return {
    match: 'single',
    transfer: candidates[0].transfer,
    transfers: [candidates[0].transfer],
  }
}

// ============================================================
// Main processor — called when an SMS arrives
// ============================================================
// sms: { sender, body, walletSlot, simNumber }
// context: { shiftId, employeeId, sims, wallets, onTransferUpdated, onBalanceUpdated }
//
// Returns: { category, amount, smsRecord, matchResult }
export async function processSms(sms, context) {
  const { sender, body, walletSlot, trusted } = sms
  const { shiftId, employeeId, sims } = context

  if (!shiftId || !employeeId || !body) return null

  // Deduplicate: Android often fires the same SMS event twice
  const cacheKey = body.trim()
  if (processSms._recentCache?.has(cacheKey)) {
    console.log('[smsProcessor] Duplicate SMS detected, skipping.')
    return null
  }
  if (!processSms._recentCache) processSms._recentCache = new Set()
  processSms._recentCache.add(cacheKey)
  setTimeout(() => processSms._recentCache?.delete(cacheKey), 60000) // clear after 60s

  // DB-backed 60s deduplication (guards against app restarts / queue drains)
  const sixtySecondsAgo = new Date(Date.now() - 60000).toISOString()
  const { data: recentDup } = await supabase
    .from('sms_transactions')
    .select('id')
    .eq('shift_id', shiftId)
    .eq('body', body)
    .gte('created_at', sixtySecondsAgo)
    .limit(1)
    .maybeSingle()
  if (recentDup) {
    console.log('[smsProcessor] Duplicate SMS detected in DB, skipping.')
    return null
  }

  const simNumber = sms.simNumber || sims?.[walletSlot] || ''
  const category = classifySms(body)
  const amount = extractAmount(body)
  const serviceFee = extractServiceFee(body)
  const phoneHint = extractPhone(body)
  const transactionRef = extractTransactionRef(body)
  const network = detectNetwork(sender)

  // 1. Save raw SMS to sms_transactions
  const { data: smsRecord, error: smsError } = await supabase
    .from('sms_transactions')
    .insert({
      shift_id: shiftId,
      wallet_index: walletSlot ?? 0,
      amount: amount || 0,
      service_fee: serviceFee,
      type: category === 'transfer_sent' ? 'sent' : category === 'transfer_received' ? 'received' : category,
      sender,
      body,
      category,
      transaction_ref: transactionRef,
      network,
      sim_number: simNumber,
    })
    .select()
    .single()

  if (smsError) {
    console.error('[smsProcessor] Failed to save SMS:', smsError)
    await logEvent({ eventType: 'error', shiftId, simNumber, description: `Failed to save SMS: ${smsError.message}` })
    return null
  }

  // 2. Log SMS received
  await logEvent({
    eventType: 'sms_received',
    shiftId,
    smsId: smsRecord.id,
    simNumber,
    description: `SMS received from ${sender}`,
    metadata: { category, amount, network },
  })

  // 3. Log classification
  await logEvent({
    eventType: 'sms_classified',
    shiftId,
    smsId: smsRecord.id,
    simNumber,
    description: `Classified as: ${category}`,
  })

  let matchResult = null

  // 4. Process based on category
  switch (category) {
    case 'transfer_sent': {
      if (!amount) break

      matchResult = await matchTransfer({
        shiftId,
        simNumber,
        amount,
        phoneHint,
        transactionRef,
        walletIndex: walletSlot,
      })

      if (matchResult.match === 'single') {
        const transfer = matchResult.transfer

        // Atomically confirm transfer & link SMS (prevents double confirmation race)
        const { data: confirmed, error: confirmErr } = await supabase.rpc('confirm_transfer', {
          p_transfer_id: transfer.id,
          p_sms_id: smsRecord.id,
          p_service_fee: serviceFee,
        })

        if (confirmErr || !confirmed?.id) {
          if (confirmErr) {
            console.error('[smsProcessor] Failed to confirm transfer:', confirmErr)
            await logEvent({
              eventType: 'error',
              shiftId,
              smsId: smsRecord.id,
              transferId: transfer.id,
              simNumber,
              description: `Failed to confirm transfer: ${confirmErr.message}`,
            })
          }
          break
        }

        // Update wallet balance
        const walletIdx = confirmed.wallet_index
        if (context.wallets && walletIdx != null && walletIdx < context.wallets.length) {
          const currentClosing = context.wallets[walletIdx]?.closing !== '' && context.wallets[walletIdx]?.closing != null 
            ? Number(context.wallets[walletIdx].closing) 
            : Number(context.wallets[walletIdx]?.opening || 0)
          const newClosing = currentClosing - amount - serviceFee
          
          await logBalanceChange({
            shiftId,
            simNumber,
            changeType: category,
            amount: amount + serviceFee,
            balanceBefore: currentClosing,
            balanceAfter: newClosing,
            smsId: smsRecord.id,
            transferId: confirmed.id,
          })

          // Notify UI to update wallet
          context.onBalanceUpdated?.(walletIdx, newClosing)
        }

        await logEvent({
          eventType: 'transfer_matched',
          shiftId,
          smsId: smsRecord.id,
          transferId: confirmed.id,
          simNumber,
          description: `Transfer ${confirmed.id} confirmed — ${amount} EGP (Fee: ${serviceFee} EGP)`,
        })

        // Notify UI to refresh transfers
        context.onTransferUpdated?.(confirmed.id, 'completed', walletIdx, false, amount)
      } else if (matchResult.match === 'ambiguous') {
        // Mark all ambiguous transfers
        for (const t of matchResult.transfers) {
          await supabase
            .from('transfers')
            .update({ status: 'ambiguous' })
            .eq('id', t.id)
        }

        await logEvent({
          eventType: 'transfer_ambiguous',
          shiftId,
          smsId: smsRecord.id,
          simNumber,
          description: `${matchResult.transfers.length} pending transfers match — manual review required`,
          metadata: { transferIds: matchResult.transfers.map(t => t.id) },
        })

        // Notify UI
        context.onTransferUpdated?.(null, 'ambiguous', walletSlot, false, amount)
      } else {
        // No match — orphaned SMS
        await logEvent({
          eventType: 'orphan_sms',
          shiftId,
          smsId: smsRecord.id,
          simNumber,
          description: `No pending transfer found for ${amount} EGP — SMS logged but no transaction created`,
        })
      }
      break
    }

    case 'transfer_received': {
      if (!amount) break

      // SECURITY: Only accept receive confirmations from trusted carrier senders.
      // Use the trusted flag from Android if available, otherwise check here.
      const senderIsTrusted = trusted !== undefined ? trusted : isTrustedSender(sender)
      if (!senderIsTrusted) {
        console.warn(`[smsProcessor] BLOCKED: Untrusted sender "${sender}" sent receive-format SMS for ${amount} EGP`)
        await logEvent({
          eventType: 'fraud_attempt',
          shiftId,
          smsId: smsRecord.id,
          simNumber,
          description: `BLOCKED: Untrusted sender "${sender}" sent receive-format SMS for ${amount} EGP`,
          metadata: { sender, body: body.substring(0, 200), amount },
        })
        // Mark SMS as rejected
        await supabase.from('sms_transactions')
          .update({ category: 'rejected_untrusted' })
          .eq('id', smsRecord.id)

        // Return blocked info so UI can show a warning to the employee
        return {
          category,
          amount,
          smsRecord,
          matchResult: null,
          blocked: { sender, amount, reason: 'untrusted_sender' },
        }
      }

      // Directly insert new completed transfer for received money
      const { data: newTransfer, error: txError } = await supabase
        .from('transfers')
        .insert({
          shift_id: shiftId,
          employee_id: employeeId,
          wallet_index: walletSlot ?? 0,
          from_number: phoneHint || 'رقم غير معروف',
          to_number: simNumber || 'شريحة غير معروفة',
          amount: amount,
          network: network || 'Vodafone Cash',
          status: 'completed',
          is_receive: true,
          sms_id: smsRecord.id,
          completed_at: new Date().toISOString()
        })
        .select()
        .single()

      if (txError) {
        console.error('[smsProcessor] Failed to save received transfer:', txError)
        await logEvent({ eventType: 'error', shiftId, simNumber, description: `Failed to save received transfer: ${txError.message}` })
        break
      }

      // Link SMS to transfer
      const { error: linkErr } = await supabase
        .from('sms_transactions')
        .update({ matched_transfer_id: newTransfer.id, processed: true })
        .eq('id', smsRecord.id)
      if (linkErr) {
        console.error('[smsProcessor] Failed to link SMS to received transfer:', linkErr)
        await logEvent({ eventType: 'error', shiftId, smsId: smsRecord.id, transferId: newTransfer.id, simNumber, description: `Failed to link SMS: ${linkErr.message}` })
      }

      // Update wallet balance (Add amount for received)
      const walletIdx = walletSlot ?? 0
      if (context.wallets && walletIdx < context.wallets.length) {
        const currentClosing = context.wallets[walletIdx]?.closing !== '' && context.wallets[walletIdx]?.closing != null 
          ? Number(context.wallets[walletIdx].closing) 
          : Number(context.wallets[walletIdx]?.opening || 0)
        const newClosing = currentClosing + amount
        
        await logBalanceChange({
          shiftId,
          simNumber,
          changeType: 'transfer_received',
          amount,
          balanceBefore: currentClosing,
          balanceAfter: newClosing,
          smsId: smsRecord.id,
          transferId: newTransfer.id,
        })

        // Notify UI to update wallet balance
        context.onBalanceUpdated?.(walletIdx, newClosing)
      }

      await logEvent({
        eventType: 'transfer_received_logged',
        shiftId,
        smsId: smsRecord.id,
        transferId: newTransfer.id,
        simNumber,
        description: `Incoming transfer of ${amount} EGP recorded automatically from ${phoneHint}`,
      })

      // Notify UI
      context.onTransferUpdated?.(newTransfer.id, 'completed', walletIdx, true, amount)
      break
    }

    case 'balance': {
      if (!amount) break

      // SET wallet balance (do not add/subtract)
      const walletIdx = walletSlot ?? 0
      if (context.wallets && walletIdx < context.wallets.length) {
        const currentClosing = context.wallets[walletIdx]?.closing !== '' && context.wallets[walletIdx]?.closing != null 
          ? Number(context.wallets[walletIdx].closing) 
          : Number(context.wallets[walletIdx]?.opening || 0)

        await logBalanceChange({
          shiftId,
          simNumber,
          changeType: 'balance_set',
          amount,
          balanceBefore: currentClosing,
          balanceAfter: amount, // SET, not add
          smsId: smsRecord.id,
        })

        // Notify UI to set wallet closing
        context.onBalanceUpdated?.(walletIdx, amount)
      }

      await logEvent({
        eventType: 'balance_updated',
        shiftId,
        smsId: smsRecord.id,
        simNumber,
        description: `Wallet balance SET to ${amount} EGP (from balance SMS)`,
      })
      break
    }

    case 'cashback': {
      // Log only — do NOT update wallet balance
      await logEvent({
        eventType: 'cashback_logged',
        shiftId,
        smsId: smsRecord.id,
        simNumber,
        description: `Cashback ${amount || 0} EGP — logged, no balance change`,
      })
      break
    }

    default: {
      await logEvent({
        eventType: 'sms_classified',
        shiftId,
        smsId: smsRecord.id,
        simNumber,
        description: `Unknown SMS category — logged for review`,
      })
      break
    }
  }

  return {
    category,
    amount,
    smsRecord,
    matchResult,
  }
}

// --- Manually confirm a transfer (for ambiguous or unmatched cases) ---
export async function manualConfirmTransfer({ transferId, shiftId, simNumber, walletIndex, wallets }) {
  const { data: transfer, error } = await supabase.rpc('confirm_transfer', {
    p_transfer_id: transferId,
  })

  if (error || !transfer?.id) {
    if (error) console.error('[smsProcessor] Manual confirm failed:', error)
    return null
  }

  // Update wallet balance
  if (wallets && walletIndex != null && walletIndex < wallets.length) {
    const currentClosing = wallets[walletIndex]?.closing !== '' && wallets[walletIndex]?.closing != null 
      ? Number(wallets[walletIndex].closing) 
      : Number(wallets[walletIndex]?.opening || 0)
    const serviceFee = Number(transfer.service_fee || 0)
    const delta = -(Number(transfer.amount || 0) + serviceFee) // outgoing transfer
    const newClosing = currentClosing + delta

    await logBalanceChange({
      shiftId,
      simNumber,
      changeType: 'transfer_sent',
      amount: Number(transfer.amount || 0) + serviceFee,
      balanceBefore: currentClosing,
      balanceAfter: newClosing,
      transferId,
    })
  }

  await logEvent({
    eventType: 'transfer_matched',
    shiftId,
    transferId,
    simNumber,
    description: `Transfer manually confirmed — ${transfer.amount} EGP (Fee: ${transfer.service_fee || 0} EGP)`,
  })

  return transfer
}
