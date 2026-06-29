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
import java.util.regex.Matcher;
import java.util.regex.Pattern;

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

        if (!isWalletSms(sender, body)) return;

        ParsedSms parsed = parseWalletSms(body);
        if (parsed == null) return;

        int walletSlot = resolveWalletSlot(context, parsed.phoneHint, subscriptionId);
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String shiftId = prefs.getString("active_shift_id", "");

        Log.d(TAG, "Wallet SMS from " + sender + " slot=" + walletSlot + " amount=" + parsed.amount);

        Intent local = new Intent(ACTION_SMS_RECEIVED);
        local.setPackage(context.getPackageName());
        local.putExtra("sender", sender);
        local.putExtra("body", body);
        local.putExtra("amount", parsed.amount);
        local.putExtra("type", parsed.type);
        local.putExtra("walletSlot", walletSlot);
        local.putExtra("shiftId", shiftId);
        local.putExtra("phoneHint", parsed.phoneHint != null ? parsed.phoneHint : "");
        context.sendBroadcast(local);

        queuePendingEvent(context, sender, body, parsed, walletSlot, shiftId);
    }

    private boolean isWalletSms(String sender, String body) {
        String s = sender.toLowerCase();
        String b = body.toLowerCase();
        boolean vodafone = s.contains("vodafone") || s.contains("vf") || s.contains("فودافون");
        boolean etisalat = s.contains("etisalat") || s.contains("e&") || s.contains("اتصالات");
        boolean orange = s.contains("orange") || s.contains("أورنج") || s.contains("اورنج");
        boolean we = s.contains("we") || s.contains("telecom") || s.contains("المصرية");
        boolean bodyHint = b.contains("cash") || b.contains("كاش")
            || b.contains("تحويل") || b.contains("transfer")
            || b.contains("egp") || b.contains("جنيه");
        return (vodafone || etisalat || orange || we) && bodyHint;
    }

    private ParsedSms parseWalletSms(String body) {
        Pattern amountPattern = Pattern.compile(
            "(?:EGP|egp|ج\\.?م|جنيه|LE|le)\\s*([0-9\u0660-\u0669]+(?:[.,][0-9\u0660-\u0669]+)?)|" +
            "([0-9\u0660-\u0669]+(?:[.,][0-9\u0660-\u0669]+)?)\\s*(?:EGP|egp|ج\\.?م|جنيه|LE|le)"
        );
        Matcher amountMatcher = amountPattern.matcher(body);
        if (!amountMatcher.find()) return null;

        String rawAmount = amountMatcher.group(1) != null ? amountMatcher.group(1) : amountMatcher.group(2);
        double amount = parseLocalizedNumber(rawAmount);
        if (amount <= 0) return null;

        String lower = body.toLowerCase();
        String type = "unknown";
        if (lower.contains("received") || lower.contains("استلام") || lower.contains("اضافة")
            || lower.contains("added") || lower.contains("ايداع") || lower.contains("إيداع")
            || lower.contains("الى محفظتك") || lower.contains("إلى محفظتك")) {
            type = "received";
        } else if (lower.contains("sent") || lower.contains("ارسال") || lower.contains("إرسال")
            || lower.contains("transfer") || lower.contains("تحويل") || lower.contains("خصم")) {
            type = "sent";
        }

        Pattern phonePattern = Pattern.compile("(01[0-9\u0660-\u0669]{9})");
        Matcher phoneMatcher = phonePattern.matcher(normalizeDigits(body));
        String phoneHint = phoneMatcher.find() ? phoneMatcher.group(1) : null;

        ParsedSms parsed = new ParsedSms();
        parsed.amount = amount;
        parsed.type = type;
        parsed.phoneHint = phoneHint;
        return parsed;
    }

    private int resolveWalletSlot(Context context, String phoneHint, int subscriptionId) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (phoneHint != null) {
            for (int i = 0; i < 5; i++) {
                String sim = prefs.getString("sim_slot_" + i, "");
                if (!sim.isEmpty() && normalizeDigits(sim).equals(normalizeDigits(phoneHint))) {
                    return i;
                }
            }
        }
        int mapped = prefs.getInt("subscription_slot_" + subscriptionId, -1);
        return mapped >= 0 ? mapped : 0;
    }

    private void queuePendingEvent(Context context, String sender, String body, ParsedSms parsed,
                                   int walletSlot, String shiftId) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            JSONArray queue = new JSONArray(prefs.getString(PENDING_SMS_KEY, "[]"));
            org.json.JSONObject item = new org.json.JSONObject();
            item.put("sender", sender);
            item.put("body", body);
            item.put("amount", parsed.amount);
            item.put("type", parsed.type);
            item.put("walletSlot", walletSlot);
            item.put("shiftId", shiftId);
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

    private static double parseLocalizedNumber(String value) {
        String normalized = normalizeDigits(value).replace(',', '.');
        try {
            return Double.parseDouble(normalized);
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private static class ParsedSms {
        double amount;
        String type;
        String phoneHint;
    }
}
