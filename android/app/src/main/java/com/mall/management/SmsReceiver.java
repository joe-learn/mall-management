package com.mall.management;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.telephony.SmsMessage;
import android.util.Log;
import org.json.JSONArray;

/**
 * SmsReceiver — Receives SMS and forwards raw data to JavaScript.
 *
 * RESPONSIBILITY: Extract raw SMS content only.
 * All classification, matching, and balance updates happen in JavaScript (smsProcessor.js).
 *
 * This receiver:
 *   1. Extracts sender, body, subscription ID
 *   2. Filters for wallet-related SMS (basic sender check)
 *   3. Resolves which SIM slot received the SMS
 *   4. Broadcasts raw data to the Capacitor PhonePlugin
 *   5. Queues the event for later drain if the app is backgrounded
 */
public class SmsReceiver extends BroadcastReceiver {

    private static final String TAG = "MallSmsReceiver";
    private static final String PREFS = "mall_management";
    private static final String PENDING_SMS_KEY = "pending_sms_events";
    public static final String ACTION_SMS_RECEIVED = "com.mall.management.SMS_RECEIVED";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !"android.provider.Telephony.SMS_RECEIVED".equals(intent.getAction())) {
            return;
        }

        Bundle bundle = intent.getExtras();
        if (bundle == null) return;

        Object[] pdus = (Object[]) bundle.get("pdus");
        if (pdus == null || pdus.length == 0) return;

        String format = bundle.getString("format");
        StringBuilder bodyBuilder = new StringBuilder();
        String sender = null;
        int subscriptionId = bundle.getInt("subscription", -1);

        for (Object pdu : pdus) {
            SmsMessage message = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? SmsMessage.createFromPdu((byte[]) pdu, format)
                : SmsMessage.createFromPdu((byte[]) pdu);
            if (message == null) continue;
            if (sender == null) sender = message.getDisplayOriginatingAddress();
            bodyBuilder.append(message.getMessageBody());
        }

        String body = bodyBuilder.toString().trim();
        if (body.isEmpty() || sender == null) return;

        // Basic filter: only forward SMS that might be wallet-related
        if (!isWalletSms(sender, body)) return;

        // SECURITY: Check if sender is a trusted carrier ID (not a personal phone number)
        boolean trusted = isTrustedSender(sender);

        int walletSlot = resolveWalletSlot(context, subscriptionId);
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String shiftId = prefs.getString("active_shift_id", "");
        String simNumber = prefs.getString("sim_slot_" + walletSlot, "");

        Log.d(TAG, "Wallet SMS from " + sender + " trusted=" + trusted + " slot=" + walletSlot + " sim=" + simNumber);

        // Broadcast raw data to PhonePlugin — no parsing here
        Intent local = new Intent(ACTION_SMS_RECEIVED);
        local.setPackage(context.getPackageName());
        local.putExtra("sender", sender);
        local.putExtra("body", body);
        local.putExtra("walletSlot", walletSlot);
        local.putExtra("shiftId", shiftId);
        local.putExtra("simNumber", simNumber);
        local.putExtra("trusted", trusted);
        context.sendBroadcast(local);

        // Queue for drain in case app is backgrounded
        queuePendingEvent(context, sender, body, walletSlot, shiftId, simNumber, trusted);
    }

    /**
     * Basic filter to check if SMS is from a known wallet provider.
     * Full classification happens in JavaScript.
     */
    static boolean isWalletSms(String sender, String body) {
        String s = normalizeDigits(sender).toLowerCase();
        String b = body.toLowerCase();
        // NOTE: s.startsWith("0100") was removed — personal phone numbers must not
        //       pass the wallet filter. Only carrier alphanumeric sender IDs are trusted.
        boolean vodafone = s.contains("vodafone") || s.contains("vf") || s.contains("فودافون")
            || s.contains("vodafone cash");
        boolean etisalat = s.contains("etisalat") || s.contains("e&") || s.contains("اتصالات")
            || s.contains("eand") || s.contains("e-money");
        boolean orange = s.contains("orange") || s.contains("أورنج") || s.contains("اورنج");
        boolean we = s.contains("we") || s.contains("telecom") || s.contains("المصرية");
        boolean bodyHint = b.contains("cash") || b.contains("كاش")
            || b.contains("تحويل") || b.contains("transfer")
            || b.contains("egp") || b.contains("جنيه")
            || b.contains("محفظ") || b.contains("wallet")
            || b.contains("رصيد") || b.contains("balance");
        return ((vodafone || etisalat || orange || we) && bodyHint) || isSuspectedScamWalletSms(b);
    }

    /**
     * Detect suspected spoofed wallet SMS from personal numbers so JS can reject,
     * log fraud_attempt, and show a red warning banner to the employee.
     */
    static boolean isSuspectedScamWalletSms(String lowerBody) {
        boolean actionPhrase = lowerBody.contains("تم استلام") || lowerBody.contains("تم تحويل")
            || lowerBody.contains("تم اضافة") || lowerBody.contains("تم إضافة")
            || lowerBody.contains("تم ارسال") || lowerBody.contains("تم إرسال")
            || lowerBody.contains("رصيد حسابك") || lowerBody.contains("رصيدك الحالي")
            || lowerBody.contains("رصيد محفظتك");
        boolean moneyOrWalletHint = lowerBody.contains("جنيه") || lowerBody.contains("egp")
            || lowerBody.contains("ج.م") || lowerBody.contains("فودافون كاش")
            || lowerBody.contains("اتصالات كاش") || lowerBody.contains("اورنج كاش")
            || lowerBody.contains("أورنج كاش") || lowerBody.contains("وي كاش");
        return actionPhrase && moneyOrWalletHint;
    }

    /**
     * SECURITY: Strict exact-match allowlist of official carrier alphanumeric IDs.
     * Personal phone numbers and any sender containing digits or spoofing affixes are NOT trusted.
     */
    static boolean isTrustedSender(String sender) {
        if (sender == null) return false;
        String s = normalizeDigits(sender).toLowerCase().trim().replaceAll("\\s+", " ");
        if (s.isEmpty() || s.matches(".*\\d.*")) return false;

        String[] trustedIds = {
            // Vodafone Cash
            "vf-cash", "vf cash", "vfcash",
            "vodafonecash", "vodafone-cash", "vodafone cash", "vodafone",
            "فودافون كاش", "فودافون",
            // Etisalat / e& Cash
            "etisalatcash", "etisalat-cash", "etisalat cash", "etisalat",
            "e&cash", "e& cash", "e&-cash", "e&money", "e& money", "e&",
            "eandcash", "eand cash", "e-money",
            "اتصالات كاش", "اتصالات",
            // Orange Cash
            "orangecash", "orange-cash", "orange cash",
            "orangemoney", "orange money", "orange",
            "أورنج كاش", "اورنج كاش", "أورنج", "اورنج",
            // WE Cash / Pay
            "wepay", "we-pay", "we pay",
            "wecash", "we-cash", "we cash", "we",
            "وي كاش", "وي باي", "المصرية للاتصالات"
        };
        for (String id : trustedIds) {
            if (s.equals(id)) return true;
        }
        return false;
    }

    /**
     * Resolve which wallet slot (0-9) received the SMS using subscription ID
     * and the active physical dual-SIM mapping saved from JS.
     */
    static int resolveWalletSlot(Context context, int subscriptionId) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);

        int physSlot = -1;
        if (subscriptionId >= 0) {
            int mapped = prefs.getInt("subscription_slot_" + subscriptionId, -1);
            if (mapped >= 0 && mapped < 10) physSlot = mapped;
        }
        if (physSlot < 0) {
            physSlot = subscriptionId >= 0
                ? Math.max(0, Math.min(subscriptionId, 9))
                : 0;
        }

        if (physSlot == 0 || physSlot == 1) {
            int mappedWallet = prefs.getInt("physical_wallet_" + physSlot, -1);
            if (mappedWallet >= 0 && mappedWallet < 10) return mappedWallet;
        }

        return physSlot;
    }

    /**
     * Queue raw SMS event for later drain (when app comes to foreground).
     */
    private void queuePendingEvent(Context context, String sender, String body,
                                   int walletSlot, String shiftId, String simNumber,
                                   boolean trusted) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            JSONArray queue = new JSONArray(prefs.getString(PENDING_SMS_KEY, "[]"));
            org.json.JSONObject item = new org.json.JSONObject();
            item.put("sender", sender);
            item.put("body", body);
            item.put("walletSlot", walletSlot);
            item.put("shiftId", shiftId);
            item.put("simNumber", simNumber);
            item.put("trusted", trusted);
            item.put("timestamp", System.currentTimeMillis());
            queue.put(item);
            prefs.edit().putString(PENDING_SMS_KEY, queue.toString()).apply();
        } catch (Exception e) {
            Log.e(TAG, "Failed to queue SMS event", e);
        }
    }

    static String drainPendingEvents(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String events = prefs.getString(PENDING_SMS_KEY, "[]");
        prefs.edit().putString(PENDING_SMS_KEY, "[]").apply();
        return events;
    }

    private static String normalizeDigits(String value) {
        if (value == null) return "";
        StringBuilder out = new StringBuilder(value.length());
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c >= '\u0660' && c <= '\u0669') {
                out.append((char) ('0' + (c - '\u0660')));
            } else {
                out.append(c);
            }
        }
        return out.toString();
    }
}
