import 'package:flutter/services.dart';

class ExamSecurity {
  static const _methods = MethodChannel('com.cetnova.mobile/exam_kiosk');
  static const _events = EventChannel('com.cetnova.mobile/exam_kiosk/events');

  static Stream<String> get events => _events
      .receiveBroadcastStream()
      .where((event) => event is String)
      .cast<String>();

  static Future<bool> startExam() async {
    await _methods.invokeMethod<bool>('startExamSecurity');
    return await _methods.invokeMethod<bool>('startExamKiosk') ?? false;
  }

  static Future<void> stopExam({required bool locked}) async {
    if (locked) await _methods.invokeMethod<bool>('stopExamKiosk');
    await _methods.invokeMethod<bool>('stopExamSecurity');
  }

  static Future<void> restoreSystemBars() async {
    await _methods.invokeMethod<void>('restoreSystemBars');
  }
}
