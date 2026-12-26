import Flutter
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate, FlutterStreamHandler {
  private var examEventSink: FlutterEventSink?
  private var isSecuringExam = false
  private var captureObserver: NSObjectProtocol?
  private var screenshotObserver: NSObjectProtocol?
  private var appCover: UIView?

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "CETNovaExamSecurity")
    let methods = FlutterMethodChannel(
      name: "com.cetnova.mobile/exam_kiosk",
      binaryMessenger: registrar.messenger()
    )
    methods.setMethodCallHandler { [weak self] call, result in
      guard let self else {
        result(FlutterError(code: "E_EXAM_SECURITY", message: "Exam security is unavailable.", details: nil))
        return
      }
      switch call.method {
      case "startExamSecurity":
        self.startExamSecurity()
        result(true)
      case "startExamKiosk":
        result(false)
      case "stopExamKiosk":
        result(true)
      case "stopExamSecurity":
        self.stopExamSecurity()
        result(true)
      case "restoreSystemBars":
        result(true)
      default:
        result(FlutterMethodNotImplemented)
      }
    }
    let events = FlutterEventChannel(
      name: "com.cetnova.mobile/exam_kiosk/events",
      binaryMessenger: registrar.messenger()
    )
    events.setStreamHandler(self)
  }

  func onListen(withArguments arguments: Any?, eventSink events: @escaping FlutterEventSink) -> FlutterError? {
    examEventSink = events
    return nil
  }

  func onCancel(withArguments arguments: Any?) -> FlutterError? {
    examEventSink = nil
    return nil
  }

  override func applicationWillResignActive(_ application: UIApplication) {
    if isSecuringExam, let window {
      let cover = UIView(frame: window.bounds)
      cover.backgroundColor = .systemBackground
      cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      window.addSubview(cover)
      appCover = cover
    }
    super.applicationWillResignActive(application)
  }

  override func applicationDidBecomeActive(_ application: UIApplication) {
    appCover?.removeFromSuperview()
    appCover = nil
    super.applicationDidBecomeActive(application)
  }

  private func startExamSecurity() {
    isSecuringExam = true
    screenshotObserver = NotificationCenter.default.addObserver(
      forName: UIApplication.userDidTakeScreenshotNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      self?.examEventSink?("screenshot_detected")
    }
    captureObserver = NotificationCenter.default.addObserver(
      forName: UIScreen.capturedDidChangeNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      guard let self else { return }
      self.examEventSink?(UIScreen.main.isCaptured
        ? "screen_recording_detected"
        : "screen_recording_stopped")
    }
  }

  private func stopExamSecurity() {
    isSecuringExam = false
    if let screenshotObserver {
      NotificationCenter.default.removeObserver(screenshotObserver)
      self.screenshotObserver = nil
    }
    if let captureObserver {
      NotificationCenter.default.removeObserver(captureObserver)
      self.captureObserver = nil
    }
    appCover?.removeFromSuperview()
    appCover = nil
  }
}
