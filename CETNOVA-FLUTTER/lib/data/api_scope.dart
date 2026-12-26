import 'package:flutter/widgets.dart';

import 'api_client.dart';

class ApiScope extends InheritedWidget {
  const ApiScope({required this.api, required super.child, super.key});

  final ApiClient api;

  static ApiClient of(BuildContext context) {
    final scope = context.dependOnInheritedWidgetOfExactType<ApiScope>();
    assert(scope != null, 'ApiScope is missing from the widget tree.');
    return scope!.api;
  }

  @override
  bool updateShouldNotify(ApiScope oldWidget) => api != oldWidget.api;
}
