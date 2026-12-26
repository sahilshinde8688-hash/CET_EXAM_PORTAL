import 'dart:convert';

import 'package:cetnova_flutter/data/api_client.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  const origin = 'https://cet-exam-portal-1.onrender.com';

  test(
    'login requests an MFA challenge from the configured CETNova API',
    () async {
      final requests = <http.Request>[];
      final client = ApiClient(
        apiOrigin: origin,
        client: MockClient((request) async {
          requests.add(request);
          if (request.url.path == '/api/auth/csrf') {
            return http.Response(
              jsonEncode({
                'csrfToken': '${DateTime.now().millisecondsSinceEpoch}.test',
              }),
              200,
              headers: {'content-type': 'application/json'},
            );
          }
          return http.Response(
            jsonEncode({
              'requiresMfa': true,
              'challengeToken': 'challenge-token',
              'expiresAt': '2026-01-01T00:00:00Z',
              'setupRequired': false,
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }),
      );

      final challenge = await client.login(
        'student@example.com',
        'password',
        true,
      );

      expect(challenge.challengeToken, 'challenge-token');
      expect(requests.map((request) => request.url.path), [
        '/api/auth/csrf',
        '/api/auth/login',
      ]);
      expect(requests.last.headers['x-csrf-token'], isNotEmpty);
      expect(requests.last.headers.containsKey('cookie'), isFalse);
      expect(jsonDecode(requests.last.body), {
        'email': 'student@example.com',
        'password': 'password',
        'rememberMe': true,
        'nativeSession': true,
      });
    },
  );

  test('rejects an incomplete native session after MFA verification', () async {
    final client = ApiClient(
      apiOrigin: origin,
      client: MockClient((request) async {
        if (request.url.path == '/api/auth/csrf') {
          return http.Response(
            jsonEncode({
              'csrfToken': '${DateTime.now().millisecondsSinceEpoch}.test',
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        return http.Response(
          jsonEncode({'id': 'student-id'}),
          200,
          headers: {'content-type': 'application/json'},
        );
      }),
    );

    await expectLater(
      client.verifyMfa('challenge-token', '123456'),
      throwsA(
        isA<ApiException>().having(
          (error) => error.message,
          'message',
          'MFA succeeded, but the API did not return a complete native session.',
        ),
      ),
    );
  });

  test('allows a private HTTP API for debug builds only', () {
    expect(
      () => ApiClient(apiOrigin: 'http://127.0.0.1:5000'),
      returnsNormally,
    );
    expect(
      () => ApiClient(apiOrigin: 'http://api.example.com'),
      throwsA(isA<ApiException>()),
    );
  });

  test('normalizes API base URLs with and without the /api suffix', () async {
    for (final origin in [
      'https://api.example.com',
      'https://api.example.com/api/',
    ]) {
      final requests = <http.Request>[];
      final client = ApiClient(
        apiOrigin: origin,
        client: MockClient((request) async {
          requests.add(request);
          return http.Response(
            jsonEncode({'success': true, 'assignments': []}),
            200,
            headers: {'content-type': 'application/json'},
          );
        }),
      );

      await client.assignedExams('access-token');
      expect(requests.single.url.path, '/api/student/mock-tests/assigned');
    }
  });
}
