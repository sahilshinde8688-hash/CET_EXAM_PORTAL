import 'dart:async';
import 'dart:convert';

import 'package:cetnova_flutter/auth/auth_controller.dart';
import 'package:cetnova_flutter/data/api_client.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  const origin = 'https://cet-exam-portal-1.onrender.com';

  test('does not publish a signed-in session until MFA verification succeeds',
      () async {
    final verification = Completer<http.Response>();
    final api = ApiClient(
      apiOrigin: origin,
      client: MockClient((request) async {
        if (request.url.path == '/api/auth/csrf') {
          return _json({
            'csrfToken': '${DateTime.now().millisecondsSinceEpoch}.test',
          });
        }
        if (request.url.path == '/api/auth/login') {
          return _json({
            'requiresMfa': true,
            'challengeToken': 'challenge-token',
            'expiresAt': '2026-01-01T00:00:00Z',
            'setupRequired': false,
          });
        }
        return verification.future;
      }),
    );
    final auth = AuthController(api: api);

    await auth.beginLogin('student@example.com', 'password', false);
    expect(auth.status, AuthStatus.mfaRequired);
    expect(auth.user, isNull);

    final verifying = auth.verifyMfa('123456');
    await Future<void>.delayed(Duration.zero);
    expect(auth.status, AuthStatus.mfaRequired);
    expect(auth.user, isNull);

    verification.complete(
      _json({
        'id': 'student-id',
        'name': 'CET Student',
        'email': 'student@example.com',
        'role': 'student',
        'accessToken': 'access-token',
        'refreshToken': 'refresh-token',
        'sessionId': 'session-id',
        'expiresAt': '2026-01-01T00:00:00Z',
        'inactivityTimeoutSeconds': 1800,
      }),
    );
    await verifying;

    expect(auth.status, AuthStatus.signedIn);
    expect(auth.user?.id, 'student-id');
    auth.dispose();
  });

  test('keeps MFA pending and surfaces the API error for an invalid code',
      () async {
    final api = ApiClient(
      apiOrigin: origin,
      client: MockClient((request) async {
        if (request.url.path == '/api/auth/csrf') {
          return _json({
            'csrfToken': '${DateTime.now().millisecondsSinceEpoch}.test',
          });
        }
        if (request.url.path == '/api/auth/login') {
          return _json({
            'requiresMfa': true,
            'challengeToken': 'challenge-token',
            'setupRequired': false,
          });
        }
        return _json({
          'message': 'Invalid or expired authentication code.',
          'code': 'MFA_INVALID',
        }, status: 400);
      }),
    );
    final auth = AuthController(api: api);
    await auth.beginLogin('student@example.com', 'password', false);

    await expectLater(auth.verifyMfa('000000'), throwsA(isA<ApiException>()));

    expect(auth.status, AuthStatus.mfaRequired);
    expect(auth.user, isNull);
    expect(auth.challenge?.challengeToken, 'challenge-token');
    auth.dispose();
  });
}

http.Response _json(Object body, {int status = 200}) => http.Response(
      jsonEncode(body),
      status,
      headers: {'content-type': 'application/json'},
    );
