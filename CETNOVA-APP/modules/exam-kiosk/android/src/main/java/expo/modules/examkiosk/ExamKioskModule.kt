package expo.modules.examkiosk

import android.app.Activity
import android.app.ActivityManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import java.util.function.Consumer
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ExamKioskModule : Module() {
  private var securityActivity: Activity? = null
  private var screenCaptureCallback: Activity.ScreenCaptureCallback? = null
  private var screenRecordingCallback: Consumer<Int>? = null
  private var screenRecordingActive = false

  override fun definition() = ModuleDefinition {
    Name("ExamKiosk")
    Events("onExamSecurityEvent")

    AsyncFunction("startExamSecurity") { promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) {
        promise.reject("E_EXAM_SECURITY_ACTIVITY", "CETNova must be in the foreground to secure the examination.", null)
        return@AsyncFunction
      }

      activity.runOnUiThread {
        try {
          if (securityActivity !== activity) unregisterScreenCaptureCallbacks()
          securityActivity = activity
          activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)

          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && screenCaptureCallback == null) {
            val callback = Activity.ScreenCaptureCallback {
              sendEvent("onExamSecurityEvent", mapOf("type" to "screenshot_detected"))
            }
            activity.registerScreenCaptureCallback(activity.mainExecutor, callback)
            screenCaptureCallback = callback
          }

          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM && screenRecordingCallback == null) {
            val callback = Consumer<Int> { state ->
              if (state == WindowManager.SCREEN_RECORDING_STATE_VISIBLE && !screenRecordingActive) {
                screenRecordingActive = true
                sendEvent("onExamSecurityEvent", mapOf("type" to "screen_recording_detected"))
              } else if (state != WindowManager.SCREEN_RECORDING_STATE_VISIBLE && screenRecordingActive) {
                screenRecordingActive = false
                sendEvent("onExamSecurityEvent", mapOf("type" to "screen_recording_stopped"))
              }
            }
            activity.windowManager.addScreenRecordingCallback(activity.mainExecutor, callback)
            screenRecordingCallback = callback
          }
          promise.resolve(true)
        } catch (error: Exception) {
          promise.reject("E_EXAM_SECURITY_START", error.message ?: "Could not secure the examination.", error)
        }
      }
    }

    AsyncFunction("stopExamSecurity") { promise: Promise ->
      val activity = appContext.currentActivity ?: securityActivity
      if (activity == null) {
        promise.resolve(false)
        return@AsyncFunction
      }

      activity.runOnUiThread {
        try {
          unregisterScreenCaptureCallbacks()
          activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
          promise.resolve(true)
        } catch (error: Exception) {
          promise.reject("E_EXAM_SECURITY_STOP", error.message ?: "Could not release examination screen security.", error)
        }
      }
    }

    AsyncFunction("startExamKiosk") { promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) {
        promise.reject("E_EXAM_KIOSK_ACTIVITY", "CETNova must be in the foreground to enter exam mode.", null)
        return@AsyncFunction
      }

      activity.runOnUiThread {
        try {
          val devicePolicyManager = activity.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
          val packageName = activity.packageName
          if (devicePolicyManager.isDeviceOwnerApp(packageName)) {
            val admin = ComponentName(activity, ExamDeviceAdminReceiver::class.java)
            devicePolicyManager.setLockTaskPackages(admin, arrayOf(packageName))
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
              devicePolicyManager.setLockTaskFeatures(admin, DevicePolicyManager.LOCK_TASK_FEATURE_NONE)
            }
          }

          if (!devicePolicyManager.isLockTaskPermitted(packageName)) {
            enterImmersiveMode(activity)
            promise.resolve(false)
            return@runOnUiThread
          }

          val activityManager = activity.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
          if (activityManager.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_LOCKED) {
            activity.startLockTask()
          }

          activity.window.decorView.post {
            val isLocked = activityManager.lockTaskModeState == ActivityManager.LOCK_TASK_MODE_LOCKED
            if (!isLocked) {
              enterImmersiveMode(activity)
              promise.resolve(false)
              return@post
            }
            enterImmersiveMode(activity)
            promise.resolve(true)
          }
        } catch (error: Exception) {
          promise.reject("E_EXAM_KIOSK_START", error.message ?: "Could not enter exam kiosk mode.", error)
        }
      }
    }

    AsyncFunction("stopExamKiosk") { promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) {
        promise.reject("E_EXAM_KIOSK_ACTIVITY", "CETNova could not exit exam kiosk mode.", null)
        return@AsyncFunction
      }

      activity.runOnUiThread {
        try {
          activity.stopLockTask()
          activity.window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_VISIBLE
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            activity.window.insetsController?.show(WindowInsets.Type.systemBars())
          }
          promise.resolve(true)
        } catch (error: Exception) {
          promise.reject("E_EXAM_KIOSK_STOP", error.message ?: "Could not exit exam kiosk mode.", error)
        }
      }
    }
  }

  private fun unregisterScreenCaptureCallbacks() {
    val activity = securityActivity
    if (activity != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      screenCaptureCallback?.let { activity.unregisterScreenCaptureCallback(it) }
    }
    if (activity != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
      screenRecordingCallback?.let { activity.windowManager.removeScreenRecordingCallback(it) }
    }
    screenCaptureCallback = null
    screenRecordingCallback = null
    screenRecordingActive = false
    securityActivity = null
  }

  private fun enterImmersiveMode(activity: Activity) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      activity.window.insetsController?.let { controller ->
        controller.hide(WindowInsets.Type.systemBars())
        controller.systemBarsBehavior =
          android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      }
    }
    val flags = (
      View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        or View.SYSTEM_UI_FLAG_FULLSCREEN
        or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
        or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
        or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
      )
    activity.window.decorView.systemUiVisibility = flags
  }
}
