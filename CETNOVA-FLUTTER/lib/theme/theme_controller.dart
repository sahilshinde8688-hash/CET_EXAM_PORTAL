import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

enum ThemePreference { system, light, dark }

class ThemeController extends ChangeNotifier {
  ThemePreference preference = ThemePreference.system;

  Future<void> load() async {
    final preferences = await SharedPreferences.getInstance();
    final value = preferences.getString('cetnova.theme');
    preference = ThemePreference.values.firstWhere(
      (item) => item.name == value,
      orElse: () => ThemePreference.system,
    );
    notifyListeners();
  }

  Future<void> setPreference(ThemePreference value) async {
    preference = value;
    notifyListeners();
    final preferences = await SharedPreferences.getInstance();
    await preferences.setString('cetnova.theme', value.name);
  }
}

class ThemeScope extends InheritedNotifier<ThemeController> {
  const ThemeScope({
    required ThemeController controller,
    required super.child,
    super.key,
  }) : super(notifier: controller);

  static ThemeController of(BuildContext context) {
    final scope = context.dependOnInheritedWidgetOfExactType<ThemeScope>();
    assert(scope != null, 'ThemeScope is missing from the widget tree.');
    return scope!.notifier!;
  }
}

class CetnovaTheme {
  static const Color lightBackground = Color(0xFFF6F7FA);
  static const Color lightAccent = Color(0xFFE85F43);
  static const Color darkBackground = Color(0xFF101725);
  static const Color darkAccent = Color(0xFFFF8065);

  static ThemeData build(Brightness brightness) {
    final dark = brightness == Brightness.dark;
    final scheme = ColorScheme.fromSeed(
      seedColor: dark ? darkAccent : lightAccent,
      brightness: brightness,
      surface: dark ? const Color(0xFF192335) : Colors.white,
      error: const Color(0xFFB91C1C),
    );
    final background = dark ? darkBackground : lightBackground;
    return ThemeData(
      useMaterial3: true,
      brightness: brightness,
      colorScheme: scheme,
      scaffoldBackgroundColor: background,
      appBarTheme: AppBarTheme(
        backgroundColor: background,
        foregroundColor: dark ? Colors.white : const Color(0xFF172235),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: scheme.surface,
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide(color: scheme.outlineVariant),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide(color: scheme.outlineVariant),
        ),
      ),
    );
  }
}
