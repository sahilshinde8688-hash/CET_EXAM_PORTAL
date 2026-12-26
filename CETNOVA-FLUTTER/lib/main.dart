import 'package:flutter/material.dart';

import 'app.dart';
import 'auth/auth_controller.dart';
import 'auth/auth_screens.dart';
import 'data/api_client.dart';
import 'data/api_scope.dart';
import 'theme/theme_controller.dart'
    show CetnovaTheme, ThemeController, ThemePreference, ThemeScope;

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(CetnovaApp(api: ApiClient()));
}

class CetnovaApp extends StatefulWidget {
  const CetnovaApp({required this.api, super.key});

  final ApiClient api;

  @override
  State<CetnovaApp> createState() => _CetnovaAppState();
}

class _CetnovaAppState extends State<CetnovaApp> {
  late final AuthController auth = AuthController(api: widget.api);
  final ThemeController appearance = ThemeController();

  @override
  void initState() {
    super.initState();
    auth.restoreSession();
    appearance.load();
  }

  @override
  void dispose() {
    auth.dispose();
    appearance.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AuthScope(
    controller: auth,
    child: ApiScope(
      api: widget.api,
      child: ThemeScope(
        controller: appearance,
        child: AnimatedBuilder(
          animation: appearance,
          builder: (context, _) => MaterialApp(
            title: 'CETNova',
            debugShowCheckedModeBanner: false,
            theme: CetnovaTheme.build(Brightness.light),
            darkTheme: CetnovaTheme.build(Brightness.dark),
            themeMode: switch (appearance.preference) {
              ThemePreference.system => ThemeMode.system,
              ThemePreference.light => ThemeMode.light,
              ThemePreference.dark => ThemeMode.dark,
            },
            home: const CetnovaGate(),
          ),
        ),
      ),
    ),
  );
}

class CetnovaGate extends StatelessWidget {
  const CetnovaGate({super.key});

  @override
  Widget build(BuildContext context) {
    final auth = AuthScope.of(context);
    return switch (auth.status) {
      AuthStatus.loading => const SessionScreen(),
      AuthStatus.restoreError => SessionScreen(
        message: auth.restoreError,
        onRetry: auth.restoreSession,
      ),
      AuthStatus.signedOut || AuthStatus.authenticating => const LoginScreen(),
      AuthStatus.mfaRequired => const MfaScreen(),
      AuthStatus.signedIn when auth.user?.mustResetPassword == true =>
        const ResetPasswordScreen(),
      AuthStatus.signedIn when auth.recoveryCodes.isNotEmpty =>
        const RecoveryCodesScreen(),
      AuthStatus.signedIn => const StudentHome(),
    };
  }
}

class SessionScreen extends StatelessWidget {
  const SessionScreen({this.message, this.onRetry, super.key});

  final String? message;
  final Future<void> Function()? onRetry;

  @override
  Widget build(BuildContext context) => Scaffold(
    body: Center(
      child: Padding(
        padding: const EdgeInsets.all(28),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (message == null)
              const CircularProgressIndicator()
            else
              const Icon(Icons.cloud_off_outlined, size: 44),
            const SizedBox(height: 18),
            Text(
              message ?? 'Restoring your secure CETNova session…',
              textAlign: TextAlign.center,
            ),
            if (onRetry != null) ...[
              const SizedBox(height: 16),
              FilledButton(
                onPressed: () => onRetry!(),
                child: const Text('Retry'),
              ),
              TextButton(
                onPressed: () => AuthScope.of(context).logout(),
                child: const Text('Sign in instead'),
              ),
            ],
          ],
        ),
      ),
    ),
  );
}

class StudentHome extends StatefulWidget {
  const StudentHome({super.key});

  @override
  State<StudentHome> createState() => _StudentHomeState();
}

class _StudentHomeState extends State<StudentHome> {
  int _index = 0;

  @override
  Widget build(BuildContext context) {
    final pages = [
      HomeTab(onSelectTab: (index) => setState(() => _index = index)),
      const ExaminationsTab(),
      const ResultsTab(),
      const ProfileTab(),
    ];
    return Scaffold(
      body: IndexedStack(index: _index, children: pages),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _index,
        onDestinationSelected: (index) => setState(() => _index = index),
        destinations: const [
          NavigationDestination(
            icon: Icon(Icons.space_dashboard_outlined),
            label: 'Home',
          ),
          NavigationDestination(
            icon: Icon(Icons.assignment_outlined),
            label: 'Exams',
          ),
          NavigationDestination(
            icon: Icon(Icons.insert_chart_outlined),
            label: 'Results',
          ),
          NavigationDestination(
            icon: Icon(Icons.account_circle_outlined),
            label: 'Profile',
          ),
        ],
      ),
    );
  }
}
