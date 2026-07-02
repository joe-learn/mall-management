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

        int walletSlot = resolveWalletSlot(context, subscriptionId);
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String shiftId = prefs.getString("active_shift_id", "");
        String simNumber = prefs.getString("sim_slot_" + walletSlot, "");

        Log.d(TAG, "Wallet SMS from " + sender + " slot=" + walletSlot + " sim=" + simNumber);

        // Broadcast raw data to PhonePlugin — no parsing here
        Intent local = new Intent(ACTION_SMS_RECEIVED);
        local.setPackage(context.getPackageName());
        local.putExtra("sender", sender);
        local.putExtra("body", body);
        local.putExtra("walletSlot", walletSlot);
        local.putExtra("shiftId", shiftId);
        local.putExtra("simNumber", simNumber);
        context.sendBroadcast(local);

        // Queue for drain in case app is backgrounded
        queuePendingEvent(context, sender, body, walletSlot, shiftId, simNumber);
    }

    /**
     * Basic filter to check if SMS is from a known wallet provider.
     * Full classification happens in JavaScript.
     */
    private boolean isWalletSms(String sender, String body) {
        String s = normalizeDigits(sender).toLowerCase();
        String b = body.toLowerCase();
        boolean vodafone = s.contains("vodafone") || s.contains("vf") || s.contains("فودافون")
            || s.startsWith("0100") || s.contains("vodafone cash");
        boolean etisalat = s.contains("etisalat") || s.contains("e&") || s.contains("اتصالات")
            || s.contains("eand") || s.contains("e-money");
        boolean orange = s.contains("orange") || s.contains("أورنج") || s.contains("اورنج");
        boolean we = s.contains("we") || s.contains("telecom") || s.contains("المصرية");
        boolean bodyHint = b.contains("cash") || b.contains("كاش")
            || b.contains("تحويل") || b.contains("transfer")
            || b.contains("egp") || b.contains("جنيه")
            || b.contains("محفظ") || b.contains("wallet")
            || b.contains("رصيد") || b.contains("balance");
        return (vodafone || etisalat || orange || we) && bodyHint;
    }

    /**
     * Resolve which wallet slot (0-4) received the SMS using subscription ID.
     */
    private int resolveWalletSlot(Context context, int subscriptionId) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);

        if (subscriptionId >= 0) {
            int mapped = prefs.getInt("subscription_slot_" + subscriptionId, -1);
            if (mapped >= 0 && mapped < 5) return mapped;
        }

        return subscriptionId >= 0
            ? Math.max(0, Math.min(subscriptionId, 4))
            : 0;
    }

    /**
     * Queue raw SMS event for later drain (when app comes to foreground).
     */
    private void queuePendingEvent(Context context, String sender, String body,
                                   int walletSlot, String shiftId, String simNumber) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            JSONArray queue = new JSONArray(prefs.getString(PENDING_SMS_KEY, "[]"));
            org.json.JSONObject item = new org.json.JSONObject();
            item.put("sender", sender);
            item.put("body", body);
            item.put("walletSlot", walletSlot);
            item.put("shiftId", shiftId);
            item.put("simNumber", simNumber);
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
