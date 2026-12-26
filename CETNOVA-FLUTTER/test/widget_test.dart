import 'package:cetnova_flutter/auth/auth_controller.dart';
import 'package:cetnova_flutter/auth/auth_screens.dart';
import 'package:cetnova_flutter/data/api_client.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';

void main() {
  testWidgets('login screen keeps student sign-in and MFA guidance visible', (
    tester,
  ) async {
    final auth = AuthController(
      api: ApiClient(
        client: MockClient((_) async => throw StateError('unused')),
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: AuthScope(controller: auth, child: const LoginScreen()),
      ),
    );

    expect(find.text('Welcome back'), findsOneWidget);
    expect(find.text('Email or student ID'), findsOneWidget);
    expect(find.text('Password'), findsOneWidget);
    expect(find.text('Keep me signed in on this device'), findsOneWidget);
    expect(find.textContaining('authenticator code'), findsOneWidget);
    auth.dispose();
  });
}
