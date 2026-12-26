package com.cetnova.mobile

import android.app.Activity
import android.app.ActivityManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.embedding.android.FlutterActivity
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel
import java.util.function.Consumer

class MainActivity : FlutterActivity() {
  private val methodChannelName = "com.cetnova.mobile/exam_kiosk"
  private val eventChannelName = "com.cetnova.mobile/exam_kiosk/events"
  private var eventSink: EventChannel.EventSink? = null
  private var screenCaptureCallback: Activity.ScreenCaptureCallback? = null
  private var screenRecordingCallback: Consumer<Int>? = null
  private var screenRecordingActive = false

  override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
    super.configureFlutterEngine(flutterEngine)
    EventChannel(flutterEngine.dartExecutor.binaryMessenger, eventChannelName)
      .setStreamHandler(object : EventChannel.StreamHandler {
        override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
          eventSink = events
        }

        override fun onCancel(arguments: Any?) {
          eventSink = null
        }
      })
    MethodChannel(flutterEngine.dartExecutor.binaryMessenger, methodChannelName)
      .setMethodCallHandler { call, result ->
        try {
          when (call.method) {
            "startExamSecurity" -> {
              startExamSecurity()
              result.success(true)
            }
            "startExamKiosk" -> result.success(startExamKiosk())
            "stopExamKiosk" -> {
              stopLockTask()
              restoreSystemBars()
              result.success(true)
            }
            "stopExamSecurity" -> {
              stopExamSecurity()
              result.success(true)
            }
            "restoreSystemBars" -> {
              restoreSystemBars()
              result.success(true)
            }
            else -> result.notImplemented()
          }
        } catch (error: Exception) {
          result.error("E_EXAM_SECURITY", error.message ?: "Could not update exam security.", null)
        }
      }
  }

  private fun startExamSecurity() {
    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && screenCaptureCallback == null) {
      val callback = Activity.ScreenCaptureCallback {
        eventSink?.success("screenshot_detected")
      }
      registerScreenCaptureCallback(mainExecutor, callback)
      screenCaptureCallback = callback
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM && screenRecordingCallback == null) {
      val callback = Consumer<Int> { state ->
        if (state == WindowManager.SCREEN_RECORDING_STATE_VISIBLE && !screenRecordingActive) {
          screenRecordingActive = true
          eventSink?.success("screen_recording_detected")
        } else if (state != WindowManager.SCREEN_RECORDING_STATE_VISIBLE && screenRecordingActive) {
          screenRecordingActive = false
          eventSink?.success("screen_recording_stopped")
        }
      }
      windowManager.addScreenRecordingCallback(mainExecutor, callback)
      screenRecordingCallback = callback
    }
    enterImmersiveMode()
    window.decorView.setOnSystemUiVisibilityChangeListener { visibility ->
      val barsVisible = visibility and (View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION) == 0
      if (barsVisible) {
        eventSink?.success("system_ui_visible")
        enterImmersiveMode()
      }
    }
  }

  private fun stopExamSecurity() {
    screenCaptureCallback?.let { callback ->
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        unregisterScreenCaptureCallback(callback)
      }
    }
    screenRecordingCallback?.let { callback ->
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
        windowManager.removeScreenRecordingCallback(callback)
      }
    }
    screenCaptureCallback = null
    screenRecordingCallback = null
    screenRecordingActive = false
    window.decorView.setOnSystemUiVisibilityChangeListener(null)
    window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
  }

  private fun startExamKiosk(): Boolean {
    val policy = getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
    if (policy.isDeviceOwnerApp(packageName)) {
      val admin = ComponentName(this, ExamDeviceAdminReceiver::class.java)
      policy.setLockTaskPackages(admin, arrayOf(packageName))
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        policy.setLockTaskFeatures(admin, DevicePolicyManager.LOCK_TASK_FEATURE_NONE)
      }
    }
    if (!policy.isLockTaskPermitted(packageName)) {
      enterImmersiveMode()
      return false
    }
    val manager = getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    if (manager.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_LOCKED) startLockTask()
    enterImmersiveMode()
    return manager.lockTaskModeState == ActivityManager.LOCK_TASK_MODE_LOCKED
  }

  private fun restoreSystemBars() {
    window.decorView.setOnSystemUiVisibilityChangeListener(null)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      window.insetsController?.show(WindowInsets.Type.systemBars())
    }
    window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_VISIBLE
  }

  private fun enterImmersiveMode() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      window.insetsController?.let { controller ->
        controller.hide(WindowInsets.Type.systemBars())
        controller.systemBarsBehavior =
          android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      }
    }
    window.decorView.systemUiVisibility = (
      View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        or View.SYSTEM_UI_FLAG_FULLSCREEN
        or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
        or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
        or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
      )
  }
}
