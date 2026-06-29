package com.mall.management;

import android.Manifest;
import android.app.role.RoleManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.telecom.TelecomManager;
import android.telephony.SubscriptionInfo;
import android.telephony.SubscriptionManager;
import android.telephony.TelephonyManager;
import android.util.Log;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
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

public class MainActivity extends BridgeActivity {

    private static final String TAG = "MallMainActivity";
    private static final int REQUEST_DEFAULT_DIALER = 1001;
    private static final String PREFS = "mall_management";

    private ActivityResultLauncher<Intent> defaultDialerLauncher;
    private PluginCall pendingDialerCall;
    private PluginCall pendingUssdCall;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PhonePlugin.class);
        super.onCreate(savedInstanceState);

        defaultDialerLauncher = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> {
                if (pendingDialerCall != null) {
                    JSObject ret = new JSObject();
                    ret.put("isDefault", isDefaultDialer());
                    pendingDialerCall.resolve(ret);
                    pendingDialerCall = null;
                }
            }
        );
    }

    void launchDefaultDialerRequest(PluginCall call) {
        pendingDialerCall = call;
        if (isDefaultDialer()) {
            JSObject ret = new JSObject();
            ret.put("isDefault", true);
            call.resolve(ret);
            pendingDialerCall = null;
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            RoleManager roleManager = getSystemService(RoleManager.class);
            if (roleManager != null && roleManager.isRoleAvailable(RoleManager.ROLE_DIALER)) {
                defaultDialerLauncher.launch(roleManager.createRequestRoleIntent(RoleManager.ROLE_DIALER));
                return;
            }
            call.reject("Default dialer role is not available on this device");
            pendingDialerCall = null;
            return;
        }

        TelecomManager telecomManager = getSystemService(TelecomManager.class);
        if (telecomManager != null) {
            Intent intent = new Intent(TelecomManager.ACTION_CHANGE_DEFAULT_DIALER);
            intent.putExtra(TelecomManager.EXTRA_CHANGE_DEFAULT_DIALER_PACKAGE_NAME, getPackageName());
            defaultDialerLauncher.launch(intent);
            return;
        }

        call.reject("TelecomManager unavailable");
        pendingDialerCall = null;
    }

    boolean isDefaultDialer() {
        TelecomManager telecomManager = getSystemService(TelecomManager.class);
        return telecomManager != null && getPackageName().equals(telecomManager.getDefaultDialerPackage());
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
        sendUssdRequest(code, simSlot, call);
    }

    private void sendUssdRequest(String code, int simSlot, PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            fallbackDialUssd(code, call);
            return;
        }

        TelephonyManager telephonyManager = getTelephonyManagerForSlot(simSlot);
        if (telephonyManager == null) {
            call.reject("No SIM found for slot " + simSlot);
            return;
        }

        Handler handler = new Handler(Looper.getMainLooper());
        telephonyManager.sendUssdRequest(code, new TelephonyManager.UssdResponseCallback() {
            @Override
            public void onReceiveUssdResponse(TelephonyManager tm, String request, CharSequence response) {
                JSObject ret = new JSObject();
                ret.put("success", true);
                ret.put("response", response != null ? response.toString() : "");
                call.resolve(ret);
            }

            @Override
            public void onReceiveUssdResponseFailed(TelephonyManager tm, String request, int failureCode) {
                Log.w(TAG, "sendUssdRequest failed: " + failureCode + ", falling back to dialer intent");
                fallbackDialUssd(code, call);
            }
        }, handler);
    }

    private TelephonyManager getTelephonyManagerForSlot(int simSlot) {
        TelephonyManager base = (TelephonyManager) getSystemService(TELEPHONY_SERVICE);
        if (base == null) return null;

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP_MR1) {
            return base;
        }

        SubscriptionManager subscriptionManager = getSystemService(SubscriptionManager.class);
        if (subscriptionManager == null) return base;

        List<SubscriptionInfo> subscriptions = subscriptionManager.getActiveSubscriptionInfoList();
        if (subscriptions == null || subscriptions.isEmpty()) return base;

        int index = Math.max(0, Math.min(simSlot, subscriptions.size() - 1));
        SubscriptionInfo info = subscriptions.get(index);
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        prefs.edit().putInt("subscription_slot_" + info.getSubscriptionId(), index).apply();
        return base.createForSubscriptionId(info.getSubscriptionId());
    }

    private void fallbackDialUssd(String code, PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CALL);
        intent.setData(Uri.fromParts("tel", code, null));
        startActivity(intent);
        JSObject ret = new JSObject();
        ret.put("success", true);
        ret.put("fallback", true);
        call.resolve(ret);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 2002 && pendingUssdCall != null) {
            PluginCall call = pendingUssdCall;
            pendingUssdCall = null;
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                int simSlot = call.getInt("simSlot", 0);
                sendUssdRequest(call.getString("code"), simSlot, call);
            } else {
                call.reject("CALL_PHONE permission denied");
            }
        }
    }

    @CapacitorPlugin(
        name = "Phone",
        permissions = {
            @Permission(alias = "phone", strings = { Manifest.permission.CALL_PHONE }),
            @Permission(alias = "sms", strings = {
                Manifest.permission.RECEIVE_SMS,
                Manifest.permission.READ_SMS
            })
        }
    )
    public static class PhonePlugin extends Plugin {

        static final String ACTION_SMS_RECEIVED = SmsReceiver.ACTION_SMS_RECEIVED;
        private BroadcastReceiver smsReceiver;

        @Override
        public void load() {
            smsReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    JSObject data = new JSObject();
                    data.put("sender", intent.getStringExtra("sender"));
                    data.put("body", intent.getStringExtra("body"));
                    data.put("amount", intent.getDoubleExtra("amount", 0));
                    data.put("type", intent.getStringExtra("type"));
                    data.put("walletSlot", intent.getIntExtra("walletSlot", 0));
                    data.put("shiftId", intent.getStringExtra("shiftId"));
                    data.put("phoneHint", intent.getStringExtra("phoneHint"));
                    notifyListeners("smsReceived", data);
                }
            };

            IntentFilter filter = new IntentFilter(ACTION_SMS_RECEIVED);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                getContext().registerReceiver(smsReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                getContext().registerReceiver(smsReceiver, filter);
            }
        }

        @Override
        protected void handleOnDestroy() {
            if (smsReceiver != null) {
                try {
                    getContext().unregisterReceiver(smsReceiver);
                } catch (IllegalArgumentException ignored) {}
            }
        }

        @PluginMethod
        public void isDefaultDialer(PluginCall call) {
            MainActivity activity = (MainActivity) getActivity();
            JSObject ret = new JSObject();
            ret.put("isDefault", activity != null && activity.isDefaultDialer());
            call.resolve(ret);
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
                for (int i = 0; i < sims.length() && i < 5; i++) {
                    try {
                        editor.putString("sim_slot_" + i, sims.getString(i));
                    } catch (Exception ignored) {
                        editor.putString("sim_slot_" + i, "");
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
