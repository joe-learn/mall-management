package com.mall.management;

import android.Manifest;
import android.app.role.RoleManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.provider.Telephony;
import android.telecom.TelecomManager;
import android.view.View;
import android.view.WindowManager;
import android.telephony.SubscriptionInfo;
import android.telephony.SubscriptionManager;
import android.telephony.TelephonyManager;
import android.util.Log;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private static final String TAG = "MallMainActivity";
    private static final String PREFS = "mall_management";

    private static final String[] SIM_SLOT_EXTRAS = {
        "com.android.phone.extra.slot",
        "com.android.phone.extra.SUBSCRIPTION",
        "com.android.phone.force.slot",
        "subscription",
        "slot",
        "simslot",
        "sim_slot",
        "simSlot",
        "slot_id",
        "simId",
        "phone",
        "android.telephony.extra.SLOT_INDEX"
    };

    private ActivityResultLauncher<Intent> defaultDialerLauncher;
    private PluginCall pendingDialerCall;
    private PluginCall pendingUssdCall;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(PhonePlugin.class);

        defaultDialerLauncher = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> {
                if (pendingDialerCall != null) {
                    JSObject ret = new JSObject();
                    ret.put("isDefault", isDefaultDialer());
                    ret.put("roleAvailable", isDialerRoleAvailable());
                    pendingDialerCall.resolve(ret);
                    pendingDialerCall = null;
                }
            }
        );

        super.onCreate(savedInstanceState);
        hideStatusBar();
    }

    @Override
    public void onResume() {
        super.onResume();
        hideStatusBar();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            hideStatusBar();
        }
    }

    private void hideStatusBar() {
        if (getWindow() == null) return;
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }

        View decorView = getWindow().getDecorView();
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), decorView);
        if (controller != null) {
            controller.setSystemBarsBehavior(
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            );
            controller.hide(WindowInsetsCompat.Type.statusBars());
        }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
            decorView.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            );
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_DIAL.equals(action) || Intent.ACTION_VIEW.equals(action)
            || Intent.ACTION_CALL.equals(action)) {
            Log.d(TAG, "Ignoring dial intent so WebView stays active: " + action);
        }
    }

    void launchDefaultDialerRequest(PluginCall call) {
        pendingDialerCall = call;
        if (isDefaultDialer()) {
            JSObject ret = new JSObject();
            ret.put("isDefault", true);
            ret.put("roleAvailable", true);
            call.resolve(ret);
            pendingDialerCall = null;
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            RoleManager roleManager = getSystemService(RoleManager.class);
            if (roleManager != null && roleManager.isRoleAvailable(RoleManager.ROLE_DIALER)) {
                try {
                    defaultDialerLauncher.launch(roleManager.createRequestRoleIntent(RoleManager.ROLE_DIALER));
                    return;
                } catch (Exception e) {
                    Log.w(TAG, "Role intent failed, trying telecom settings", e);
                }
            }
        }

        try {
            Intent intent = new Intent(TelecomManager.ACTION_CHANGE_DEFAULT_DIALER);
            intent.putExtra(TelecomManager.EXTRA_CHANGE_DEFAULT_DIALER_PACKAGE_NAME, getPackageName());
            defaultDialerLauncher.launch(intent);
            return;
        } catch (Exception e) {
            Log.w(TAG, "Telecom change dialer failed, opening default apps settings", e);
        }

        try {
            Intent settings = new Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS);
            defaultDialerLauncher.launch(settings);
        } catch (Exception e) {
            call.reject("Cannot open default dialer settings: " + e.getMessage());
            pendingDialerCall = null;
        }
    }

    boolean isDefaultDialer() {
        TelecomManager telecomManager = getSystemService(TelecomManager.class);
        return telecomManager != null && getPackageName().equals(telecomManager.getDefaultDialerPackage());
    }

    boolean isDialerRoleAvailable() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            RoleManager roleManager = getSystemService(RoleManager.class);
            return roleManager != null && roleManager.isRoleAvailable(RoleManager.ROLE_DIALER);
        }
        return true;
    }

    JSObject getDialerStatusObject() {
        JSObject ret = new JSObject();
        ret.put("isDefault", isDefaultDialer());
        ret.put("roleAvailable", isDialerRoleAvailable());
        TelecomManager tm = getSystemService(TelecomManager.class);
        ret.put("currentDefault", tm != null ? tm.getDefaultDialerPackage() : "");
        ret.put("packageName", getPackageName());
        return ret;
    }

    void executeUssd(PluginCall call) {
        String code = call.getString("code");
        if (code == null || code.isEmpty()) {
            call.reject("No USSD code");
            return;
        }

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CALL_PHONE)
            != PackageManager.PERMISSION_GRANTED) {
            pendingUssdCall = call;
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.CALL_PHONE}, 2002);
            return;
        }

        int simSlot = call.getInt("simSlot", 0);
        int physicalSlot = call.getInt("physicalSlot", -1);
        int dialSlot = (physicalSlot == 0 || physicalSlot == 1) ? physicalSlot : simSlot;
        boolean silent = call.getBoolean("silent", false);
        sendUssdRequest(code, dialSlot, silent, call);
    }

    private void sendUssdRequest(String code, int simSlot, boolean silent, PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && (silent || isDefaultDialer())) {
            TelephonyManager telephonyManager = getTelephonyManagerForSlot(simSlot);
            if (telephonyManager != null) {
                Handler handler = new Handler(Looper.getMainLooper());
                Log.d("USSD_DIAG", "sendUssdRequest code=\"" + code + "\" silent=" + silent + " len=" + code.length());
                try {
                    telephonyManager.sendUssdRequest(code, new TelephonyManager.UssdResponseCallback() {
                        @Override
                        public void onReceiveUssdResponse(TelephonyManager tm, String request, CharSequence response) {
                            runOnUiThread(() -> {
                                JSObject ret = new JSObject();
                                ret.put("success", true);
                                ret.put("method", "sendUssdRequest");
                                ret.put("response", response != null ? response.toString() : "");
                                call.resolve(ret);
                            });
                        }

                        @Override
                        public void onReceiveUssdResponseFailed(TelephonyManager tm, String request, int failureCode) {
                            Log.w(TAG, "sendUssdRequest failed: " + failureCode);
                            runOnUiThread(() -> fallbackDialUssd(code, simSlot, call));
                        }
                    }, handler);
                    return;
                } catch (SecurityException e) {
                    Log.w(TAG, "sendUssdRequest SecurityException: " + e.getMessage());
                    fallbackDialUssd(code, simSlot, call);
                    return;
                }
            }
        }

        fallbackDialUssd(code, simSlot, call);
    }

    private TelephonyManager getTelephonyManagerForSlot(int simSlot) {
        TelephonyManager base = (TelephonyManager) getSystemService(TELEPHONY_SERVICE);
        if (base == null) return null;

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP_MR1) {
            return base;
        }

        SubscriptionManager subscriptionManager = getSystemService(SubscriptionManager.class);
        if (subscriptionManager == null) return base;

        List<SubscriptionInfo> subscriptions;
        try {
            subscriptions = subscriptionManager.getActiveSubscriptionInfoList();
        } catch (SecurityException e) {
            Log.w(TAG, "getActiveSubscriptionInfoList denied: " + e.getMessage());
            return base;
        }
        if (subscriptions == null || subscriptions.isEmpty()) return base;

        SubscriptionInfo selected = null;
        for (SubscriptionInfo info : subscriptions) {
            if (info.getSimSlotIndex() == simSlot) {
                selected = info;
                break;
            }
        }
        if (selected == null) {
            int index = Math.max(0, Math.min(simSlot, subscriptions.size() - 1));
            selected = subscriptions.get(index);
        }

        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        prefs.edit()
            .putInt("subscription_slot_" + selected.getSubscriptionId(), selected.getSimSlotIndex())
            .apply();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            return base.createForSubscriptionId(selected.getSubscriptionId());
        }
        return base;
    }

    private int getSubscriptionIdForSlot(int simSlot) {
        SubscriptionManager sm = getSystemService(SubscriptionManager.class);
        if (sm == null) return -1;
        List<SubscriptionInfo> subs;
        try {
            subs = sm.getActiveSubscriptionInfoList();
        } catch (SecurityException e) {
            Log.w(TAG, "getActiveSubscriptionInfoList denied in getSubscriptionIdForSlot: " + e.getMessage());
            return -1;
        }
        if (subs == null || subs.isEmpty()) return -1;
        for (SubscriptionInfo info : subs) {
            if (info.getSimSlotIndex() == simSlot) return info.getSubscriptionId();
        }
        if (simSlot >= 0 && simSlot < subs.size()) {
            return subs.get(simSlot).getSubscriptionId();
        }
        return subs.get(0).getSubscriptionId();
    }

    private void fallbackDialUssd(String code, int simSlot, PluginCall call) {
        String dialCode = code.replace("#", "%23");

        Intent intent = new Intent(Intent.ACTION_CALL);
        intent.setData(Uri.parse("tel:" + dialCode));

        Log.d("USSD_DIAG", "fallback originalCode=\"" + code + "\" len=" + code.length());
        Log.d("USSD_DIAG", "fallback dialCode=\"" + dialCode + "\" len=" + dialCode.length());
        Log.d("USSD_DIAG", "fallback URI=" + intent.getData().toString());

        int subscriptionId = getSubscriptionIdForSlot(simSlot);
        intent.putExtra("com.android.phone.force.slot", true);
        intent.putExtra("com.android.phone.extra.slot", simSlot);
        if (subscriptionId >= 0) {
            intent.putExtra("com.android.phone.extra.SUBSCRIPTION", subscriptionId);
            intent.putExtra("subscription", subscriptionId);
        }
        for (String extra : SIM_SLOT_EXTRAS) {
            intent.putExtra(extra, simSlot);
        }

        try {
            startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("success", true);
            ret.put("fallback", true);
            ret.put("method", "ACTION_CALL");
            ret.put("simSlot", simSlot);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to dial USSD: " + e.getMessage());
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 2002 && pendingUssdCall != null) {
            PluginCall call = pendingUssdCall;
            pendingUssdCall = null;
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                int simSlot = call.getInt("simSlot", 0);
                int physicalSlot = call.getInt("physicalSlot", -1);
                int dialSlot = (physicalSlot == 0 || physicalSlot == 1) ? physicalSlot : simSlot;
                boolean silent = call.getBoolean("silent", false);
                sendUssdRequest(call.getString("code"), dialSlot, silent, call);
            } else {
                call.reject("CALL_PHONE permission denied");
            }
        }
    }

    @CapacitorPlugin(
        name = "Phone",
        permissions = {
            @Permission(alias = "phone", strings = {
                Manifest.permission.CALL_PHONE,
                Manifest.permission.READ_PHONE_STATE
            }),
            @Permission(alias = "sms", strings = {
                Manifest.permission.RECEIVE_SMS,
                Manifest.permission.READ_SMS
            })
        }
    )
    public static class PhonePlugin extends Plugin {

        static final String ACTION_SMS_RECEIVED = SmsReceiver.ACTION_SMS_RECEIVED;
        static final String ACTION_USSD_RESPONSE = "com.mall.management.USSD_RESPONSE";
        private BroadcastReceiver smsReceiver;
        private BroadcastReceiver ussdReceiver;

        @Override
        public void load() {
            smsReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    // Pass raw SMS data only — classification happens in JS (smsProcessor.js)
                    JSObject data = new JSObject();
                    data.put("sender", intent.getStringExtra("sender"));
                    data.put("body", intent.getStringExtra("body"));
                    data.put("walletSlot", intent.getIntExtra("walletSlot", 0));
                    data.put("shiftId", intent.getStringExtra("shiftId"));
                    data.put("simNumber", intent.getStringExtra("simNumber"));
                    data.put("trusted", intent.getBooleanExtra("trusted", false));
                    notifyListeners("smsReceived", data);
                }
            };
            
            ussdReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    JSObject data = new JSObject();
                    data.put("response", intent.getStringExtra("response"));
                    notifyListeners("ussdResponse", data);
                }
            };

            IntentFilter filter = new IntentFilter(ACTION_SMS_RECEIVED);
            IntentFilter ussdFilter = new IntentFilter(ACTION_USSD_RESPONSE);
            
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                getContext().registerReceiver(smsReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
                getContext().registerReceiver(ussdReceiver, ussdFilter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                getContext().registerReceiver(smsReceiver, filter);
                getContext().registerReceiver(ussdReceiver, ussdFilter);
            }
        }

        @Override
        protected void handleOnDestroy() {
            if (smsReceiver != null) {
                try { getContext().unregisterReceiver(smsReceiver); } catch (Exception ignored) {}
            }
            if (ussdReceiver != null) {
                try { getContext().unregisterReceiver(ussdReceiver); } catch (Exception ignored) {}
            }
        }

        @PluginMethod
        public void isDefaultDialer(PluginCall call) {
            MainActivity activity = (MainActivity) getActivity();
            if (activity == null) {
                call.reject("Activity unavailable");
                return;
            }
            call.resolve(activity.getDialerStatusObject());
        }

        @PluginMethod
        public void getDialerStatus(PluginCall call) {
            MainActivity activity = (MainActivity) getActivity();
            if (activity == null) {
                call.reject("Activity unavailable");
                return;
            }
            call.resolve(activity.getDialerStatusObject());
        }

        @PluginMethod
        public void requestDefaultDialer(PluginCall call) {
            MainActivity activity = (MainActivity) getActivity();
            if (activity == null) {
                call.reject("Activity unavailable");
                return;
            }
            activity.launchDefaultDialerRequest(call);
        }

        @PluginMethod
        public void sendUssd(PluginCall call) {
            if (getPermissionState("phone") != com.getcapacitor.PermissionState.GRANTED) {
                requestPermissionForAlias("phone", call, "phonePermsCallback");
                return;
            }
            MainActivity activity = (MainActivity) getActivity();
            if (activity == null) {
                call.reject("Activity unavailable");
                return;
            }
            activity.executeUssd(call);
        }

        @PermissionCallback
        private void phonePermsCallback(PluginCall call) {
            if (getPermissionState("phone") == com.getcapacitor.PermissionState.GRANTED) {
                MainActivity activity = (MainActivity) getActivity();
                if (activity != null) activity.executeUssd(call);
                else call.reject("Activity unavailable");
            } else {
                call.reject("CALL_PHONE permission denied");
            }
        }

        @PluginMethod
        public void requestSmsPermissions(PluginCall call) {
            if (getPermissionState("sms") == com.getcapacitor.PermissionState.GRANTED) {
                call.resolve();
                return;
            }
            requestPermissionForAlias("sms", call, "smsPermsCallback");
        }

        @PermissionCallback
        private void smsPermsCallback(PluginCall call) {
            if (getPermissionState("sms") == com.getcapacitor.PermissionState.GRANTED) {
                call.resolve();
            } else {
                call.reject("SMS permissions denied");
            }
        }

        @PluginMethod
        public void setShiftContext(PluginCall call) {
            String shiftId = call.getString("shiftId", "");
            JSArray sims = call.getArray("sims");
            SharedPreferences prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            SharedPreferences.Editor editor = prefs.edit().putString("active_shift_id", shiftId);

            if (sims != null) {
                for (int i = 0; i < sims.length() && i < 10; i++) {
                    try {
                        editor.putString("sim_slot_" + i, sims.getString(i));
                    } catch (Exception ignored) {
                        editor.putString("sim_slot_" + i, "");
                    }
                }
            }

            JSArray physicalSlots = call.getArray("physicalSlots");
            if (physicalSlots != null) {
                editor.putInt("physical_wallet_0", -1);
                editor.putInt("physical_wallet_1", -1);
                for (int i = 0; i < physicalSlots.length() && i < 10; i++) {
                    try {
                        if (!physicalSlots.isNull(i)) {
                            int phys = physicalSlots.getInt(i);
                            if (phys == 0 || phys == 1) {
                                editor.putInt("physical_wallet_" + phys, i);
                            }
                        }
                    } catch (Exception ignored) {}
                }
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP_MR1) {
                SubscriptionManager sm = getContext().getSystemService(SubscriptionManager.class);
                if (sm != null) {
                    try {
                        List<SubscriptionInfo> subs = sm.getActiveSubscriptionInfoList();
                        if (subs != null) {
                            for (SubscriptionInfo info : subs) {
                                editor.putInt(
                                    "subscription_slot_" + info.getSubscriptionId(),
                                    info.getSimSlotIndex()
                                );
                            }
                        }
                    } catch (SecurityException e) {
                        Log.w(TAG, "getActiveSubscriptionInfoList denied in setShiftContext: " + e.getMessage());
                    }
                }
            }

            editor.apply();
            call.resolve();
        }

        @PluginMethod
        public void drainPendingSms(PluginCall call) {
            String events = SmsReceiver.drainPendingEvents(getContext());
            JSObject ret = new JSObject();
            ret.put("events", events);
            call.resolve(ret);
        }

        @PluginMethod
        public void readRecentSms(PluginCall call) {
            JSObject ret = new JSObject();
            if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_SMS)
                != PackageManager.PERMISSION_GRANTED) {
                ret.put("granted", false);
                ret.put("events", "[]");
                call.resolve(ret);
                return;
            }

            long defaultSince = System.currentTimeMillis() - 120_000L;
            Long sinceMsObj = call.getLong("sinceMs", defaultSince);
            long sinceMs = sinceMsObj != null ? sinceMsObj : defaultSince;

            SharedPreferences prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String shiftId = prefs.getString("active_shift_id", "");
            JSONArray array = new JSONArray();

            Cursor cursor = null;
            try {
                try {
                    cursor = getContext().getContentResolver().query(
                        Telephony.Sms.Inbox.CONTENT_URI,
                        new String[]{"address", "body", "date", "sub_id"},
                        "date >= ?",
                        new String[]{String.valueOf(sinceMs)},
                        "date ASC"
                    );
                } catch (IllegalArgumentException e) {
                    cursor = getContext().getContentResolver().query(
                        Telephony.Sms.Inbox.CONTENT_URI,
                        new String[]{"address", "body", "date"},
                        "date >= ?",
                        new String[]{String.valueOf(sinceMs)},
                        "date ASC"
                    );
                }

                if (cursor != null) {
                    int addrIdx = cursor.getColumnIndex("address");
                    int bodyIdx = cursor.getColumnIndex("body");
                    int dateIdx = cursor.getColumnIndex("date");
                    int subIdx = cursor.getColumnIndex("sub_id");
                    int count = 0;

                    while (cursor.moveToNext() && count < 15) {
                        String sender = addrIdx >= 0 ? cursor.getString(addrIdx) : null;
                        String body = bodyIdx >= 0 ? cursor.getString(bodyIdx) : null;
                        if (sender == null || body == null) continue;
                        String trimmedBody = body.trim();
                        if (trimmedBody.isEmpty() || !SmsReceiver.isWalletSms(sender, trimmedBody)) continue;

                        int subscriptionId = subIdx >= 0 ? cursor.getInt(subIdx) : -1;
                        int walletSlot = SmsReceiver.resolveWalletSlot(getContext(), subscriptionId);
                        String simNumber = prefs.getString("sim_slot_" + walletSlot, "");
                        long ts = dateIdx >= 0 ? cursor.getLong(dateIdx) : System.currentTimeMillis();

                        JSONObject item = new JSONObject();
                        item.put("sender", sender);
                        item.put("body", trimmedBody);
                        item.put("walletSlot", walletSlot);
                        item.put("shiftId", shiftId);
                        item.put("simNumber", simNumber);
                        item.put("trusted", SmsReceiver.isTrustedSender(sender));
                        item.put("timestamp", ts);
                        array.put(item);
                        count++;
                    }
                }
            } catch (Exception e) {
                Log.e(TAG, "readRecentSms failed", e);
            } finally {
                if (cursor != null) cursor.close();
            }

            ret.put("granted", true);
            ret.put("events", array.toString());
            call.resolve(ret);
        }

        @PluginMethod
        public void openAppSettings(PluginCall call) {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.fromParts("package", getContext().getPackageName(), null));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        }

        @PluginMethod
        public void openAccessibilitySettings(PluginCall call) {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(intent);
            call.resolve();
        }

        @PluginMethod
        public void call(PluginCall call) {
            sendUssd(call);
        }
    }
}
