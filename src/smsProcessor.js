import { supabase } from './supabase'
import {
  normalizeDigits,
  roundMoney,
  extractAmount,
  extractBalanceAmount,
  extractServiceFee,
  extractPhone,
  extractTransactionRef,
  detectNetwork,
  isTrustedSender,
  classifySms,
  computeWalletBalanceUpdate,
  resolveTargetWalletIndex,
} from './smsParser'

const NETWORK_LABELS = {
  vodafone: 'Vodafone Cash',
  etisalat: 'Etisalat Cash',
  orange: 'Orange Cash',
  we: 'WE Cash',
}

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
async function matchTransfer({ shiftId, amount, phoneHint, transactionRef, walletIndex, physicalSlots = [] }) {
  // Find all pending transfers for this shift
  let query = supabase
    .from('transfers')
    .select('*')
    .eq('shift_id', shiftId)
    .eq('status', 'pending')

  // Note: We no longer strictly filter by wallet_index here to avoid bugs where
  // Android misreports the SIM slot. Instead, we add a bonus to the score below,
  // and exclude archived/removed SIM wallets when active physical slots are tracked.

  const { data: pending, error } = await query.order('created_at', { ascending: true })

  if (error || !pending || pending.length === 0) {
    return { match: 'none', transfer: null, transfers: [] }
  }

  const hasActivePhysical = Array.isArray(physicalSlots) && physicalSlots.some(p => p === 0 || p === 1)

  // Score each pending transfer
  const candidates = []
  const now = Date.now()
  const TIME_WINDOW_MS = 15 * 60 * 1000 // 15 minutes

  for (const t of pending) {
    // Never let a stale pending transfer on an archived/removed SIM match or create ambiguity
    if (hasActivePhysical && physicalSlots[t.wallet_index] !== 0 && physicalSlots[t.wallet_index] !== 1) {
      continue
    }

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
  // Include sender in dedup key so a spoofed SMS cannot poison dedup for a real carrier SMS
  const cacheKey = `${(sender || '').trim().toLowerCase()}::${body.trim()}`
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
    .eq('sender', sender)
    .eq('body', body)
    .gte('created_at', sixtySecondsAgo)
    .limit(1)
    .maybeSingle()
  if (recentDup) {
    console.log('[smsProcessor] Duplicate SMS detected in DB, skipping.')
    return null
  }

  const category = classifySms(body)
  const amount = category === 'balance' ? extractBalanceAmount(body) : extractAmount(body)
  const serviceFee = extractServiceFee(body)
  const phoneHint = extractPhone(body)
  const transactionRef = extractTransactionRef(body)
  const network = detectNetwork(sender)

  // SECURITY: Always enforce strict JS exact-match allowlist even if an older APK passed trusted=true
  const senderIsTrusted = isTrustedSender(sender) && trusted !== false
  const isFinancialCategory =
    category === 'transfer_sent' || category === 'transfer_received' || category === 'balance'

  // Resolve target wallet before saving (for balance and receive SMS)
  const needsTargetResolution = category === 'balance' || category === 'transfer_received'
  const target = needsTargetResolution
    ? resolveTargetWalletIndex({
        walletSlot,
        simNumber: sms.simNumber,
        network,
        sims: sims || [],
        physicalSlots: context.physicalSlots || [],
        pendingBalanceCheck: context.pendingBalanceCheck,
        isBalance: category === 'balance',
      })
    : { index: Math.max(0, Math.min(walletSlot ?? 0, 9)), mismatch: false }

  const storedWalletIndex = target.index != null
    ? Math.max(0, Math.min(target.index, 9))
    : Math.max(0, Math.min(walletSlot ?? 0, 9))
  const simNumber = (target.index != null ? sims?.[target.index] : '') || sms.simNumber || sims?.[walletSlot] || ''

  const savedCategory = isFinancialCategory && !senderIsTrusted ? 'rejected_untrusted' : category

  // 1. Save raw SMS to sms_transactions
  const { data: smsRecord, error: smsError } = await supabase
    .from('sms_transactions')
    .insert({
      shift_id: shiftId,
      wallet_index: storedWalletIndex,
      amount: amount ?? 0,
      service_fee: serviceFee,
      type: category === 'transfer_sent' ? 'sent' : category === 'transfer_received' ? 'received' : category,
      sender,
      body,
      category: savedCategory,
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
    metadata: { category: savedCategory, amount, network },
  })

  // 3. Anti-fraud gate: block ALL financial SMS categories from untrusted senders
  if (isFinancialCategory && !senderIsTrusted) {
    console.warn(`[smsProcessor] BLOCKED: Untrusted sender "${sender}" sent ${category} SMS for ${amount ?? 'N/A'} EGP`)
    await logEvent({
      eventType: 'fraud_attempt',
      shiftId,
      smsId: smsRecord.id,
      simNumber,
      description: `BLOCKED: Untrusted sender "${sender}" sent ${category} SMS for ${amount ?? 'N/A'} EGP`,
      metadata: { sender, intendedCategory: category, body: body.substring(0, 200), amount },
    })

    return {
      category: 'rejected_untrusted',
      intendedCategory: category,
      amount,
      smsRecord,
      matchResult: null,
      blocked: { sender, amount, category, reason: 'untrusted_sender' },
    }
  }

  // 4. Log classification
  await logEvent({
    eventType: 'sms_classified',
    shiftId,
    smsId: smsRecord.id,
    simNumber,
    description: `Classified as: ${category}`,
  })

  const getCurrentWallets = () => (context.getWallets ? context.getWallets() : context.wallets)
  let matchResult = null

  // 5. Process based on category
  switch (category) {
    case 'transfer_sent': {
      if (!amount) break

      matchResult = await matchTransfer({
        shiftId,
        amount,
        phoneHint,
        transactionRef,
        walletIndex: walletSlot,
        physicalSlots: context.physicalSlots || [],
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
        const currentWallets = getCurrentWallets()
        if (currentWallets && walletIdx != null && walletIdx < currentWallets.length) {
          const { balanceBefore, balanceAfter } = computeWalletBalanceUpdate(
            currentWallets[walletIdx],
            { type: 'transfer_sent', amount, serviceFee }
          )

          await logBalanceChange({
            shiftId,
            simNumber: sims?.[walletIdx] || simNumber,
            changeType: category,
            amount: roundMoney(amount + serviceFee),
            balanceBefore,
            balanceAfter,
            smsId: smsRecord.id,
            transferId: confirmed.id,
          })

          // Notify UI to update wallet
          context.onBalanceUpdated?.(walletIdx, {
            type: 'transfer_sent',
            amount,
            serviceFee,
            balanceAfter,
          })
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

      if (target.mismatch || target.index == null) {
        await logEvent({
          eventType: 'wallet_mismatch',
          shiftId,
          smsId: smsRecord.id,
          simNumber,
          description: `Incoming transfer SMS (${amount} EGP) from ${sender} does not match any configured ${network || 'unknown'} wallet`,
          metadata: { sender, network, walletSlot, amount },
        })
        return {
          category,
          amount,
          smsRecord,
          matchResult: null,
          skippedReason: 'wallet_mismatch',
        }
      }

      const walletIdx = target.index
      const roundedAmount = roundMoney(amount)
      const receiveCommission = roundMoney(
        context.getReceiveCommission ? context.getReceiveCommission(roundedAmount) : 0
      )

      // Directly insert new completed transfer for received money
      const { data: newTransfer, error: txError } = await supabase
        .from('transfers')
        .insert({
          shift_id: shiftId,
          employee_id: employeeId,
          wallet_index: walletIdx,
          from_number: phoneHint || 'رقم غير معروف',
          to_number: simNumber || 'شريحة غير معروفة',
          amount: roundedAmount,
          commission: receiveCommission,
          network: NETWORK_LABELS[network] || 'Vodafone Cash',
          status: 'completed',
          is_receive: true,
          sms_id: smsRecord.id,
          completed_at: new Date().toISOString(),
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
      const currentWallets = getCurrentWallets()
      if (currentWallets && walletIdx < currentWallets.length) {
        const { balanceBefore, balanceAfter } = computeWalletBalanceUpdate(
          currentWallets[walletIdx],
          { type: 'transfer_received', amount: roundedAmount }
        )

        await logBalanceChange({
          shiftId,
          simNumber,
          changeType: 'transfer_received',
          amount: roundedAmount,
          balanceBefore,
          balanceAfter,
          smsId: smsRecord.id,
          transferId: newTransfer.id,
        })

        // Notify UI to update wallet balance
        context.onBalanceUpdated?.(walletIdx, {
          type: 'transfer_received',
          amount: roundedAmount,
          balanceAfter,
        })
      }

      await logEvent({
        eventType: 'transfer_received_logged',
        shiftId,
        smsId: smsRecord.id,
        transferId: newTransfer.id,
        simNumber,
        description: `Incoming transfer of ${roundedAmount} EGP recorded automatically from ${phoneHint}`,
      })

      // Notify UI
      context.onTransferUpdated?.(newTransfer.id, 'completed', walletIdx, true, roundedAmount, receiveCommission)
      break
    }

    case 'balance': {
      if (amount == null) break

      if (target.mismatch || target.index == null) {
        await logEvent({
          eventType: 'wallet_mismatch',
          shiftId,
          smsId: smsRecord.id,
          simNumber,
          description: `Balance SMS (${amount} EGP) from ${sender} does not match any configured ${network || 'unknown'} wallet`,
          metadata: { sender, network, walletSlot, amount },
        })
        return {
          category,
          amount,
          smsRecord,
          matchResult: null,
          skippedReason: 'wallet_mismatch',
        }
      }

      const walletIdx = target.index
      const currentWallets = getCurrentWallets()
      let setOpening = false
      let balanceBefore = 0
      let balanceAfter = roundMoney(amount)

      if (currentWallets && walletIdx < currentWallets.length) {
        const calc = computeWalletBalanceUpdate(currentWallets[walletIdx], {
          type: 'balance_set',
          amount,
        })
        setOpening = calc.setOpening
        balanceBefore = calc.balanceBefore
        balanceAfter = calc.balanceAfter

        await logBalanceChange({
          shiftId,
          simNumber,
          changeType: 'balance_set',
          amount: balanceAfter,
          balanceBefore,
          balanceAfter,
          smsId: smsRecord.id,
        })

        // Notify UI to set wallet opening+closing (first time) or closing only
        context.onBalanceUpdated?.(walletIdx, {
          type: 'balance_set',
          amount: balanceAfter,
          setOpening,
          balanceAfter,
        })
      }

      await logEvent({
        eventType: 'balance_updated',
        shiftId,
        smsId: smsRecord.id,
        simNumber,
        description: setOpening
          ? `Wallet opening & closing initialized to ${balanceAfter} EGP (from balance SMS)`
          : `Wallet closing balance updated to ${balanceAfter} EGP (from balance SMS)`,
      })

      return {
        category,
        amount: balanceAfter,
        smsRecord,
        matchResult: null,
        walletIdx,
        appliedAsOpening: setOpening,
        unchanged: !setOpening && balanceBefore === balanceAfter,
      }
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
    const serviceFee = Number(transfer.service_fee || 0)
    const transferAmt = Number(transfer.amount || 0)
    const { balanceBefore, balanceAfter } = computeWalletBalanceUpdate(wallets[walletIndex], {
      type: 'transfer_sent',
      amount: transferAmt,
      serviceFee,
    })

    await logBalanceChange({
      shiftId,
      simNumber,
      changeType: 'transfer_sent',
      amount: roundMoney(transferAmt + serviceFee),
      balanceBefore,
      balanceAfter,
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
