import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

const defaultApiOrigin = 'https://cet-exam-portal-1.onrender.com';
const configuredApiOrigin = String.fromEnvironment(
  'EXPO_PUBLIC_API_URL',
  defaultValue: defaultApiOrigin,
);

class ApiException implements Exception {
  const ApiException(this.message, {this.statusCode, this.code});

  final String message;
  final int? statusCode;
  final String? code;

  @override
  String toString() => message;
}

class AuthUser {
  const AuthUser({
    required this.id,
    required this.name,
    required this.email,
    this.branch,
    this.mhcetId,
    this.photo,
    this.mustResetPassword = false,
  });

  final String id;
  final String name;
  final String email;
  final String? branch;
  final String? mhcetId;
  final String? photo;
  final bool mustResetPassword;

  factory AuthUser.fromJson(Map<String, dynamic> json) => AuthUser(
    id: _string(json['id'] ?? json['_id']),
    name: _string(json['name']),
    email: _string(json['email']),
    branch: json['branch']?.toString(),
    mhcetId: json['mhcetId']?.toString(),
    photo: json['photo']?.toString(),
    mustResetPassword: json['mustResetPassword'] == true,
  );
}

class MfaChallenge {
  const MfaChallenge({
    required this.challengeToken,
    required this.setupRequired,
    this.expiresAt,
    this.qrCodeDataUrl,
    this.manualSecret,
  });

  final String challengeToken;
  final bool setupRequired;
  final String? expiresAt;
  final String? qrCodeDataUrl;
  final String? manualSecret;

  factory MfaChallenge.fromJson(Map<String, dynamic> json) {
    if (json['requiresMfa'] != true || json['challengeToken'] is! String) {
      throw const ApiException(
        'The API did not return the expected MFA challenge.',
      );
    }
    return MfaChallenge(
      challengeToken: json['challengeToken'] as String,
      setupRequired: json['setupRequired'] == true,
      expiresAt: json['expiresAt']?.toString(),
      qrCodeDataUrl: json['qrCodeDataUrl']?.toString(),
      manualSecret: json['manualSecret']?.toString(),
    );
  }
}

class AuthSession {
  const AuthSession({
    required this.user,
    required this.accessToken,
    required this.refreshToken,
    this.backupCodes = const [],
  });

  final AuthUser user;
  final String accessToken;
  final String refreshToken;
  final List<String> backupCodes;

  factory AuthSession.fromJson(Map<String, dynamic> json) {
    final userData = json['user'] is Map
        ? Map<String, dynamic>.from(json['user'] as Map)
        : json;
    final accessToken = json['accessToken'];
    final refreshToken = json['refreshToken'];
    final user = AuthUser.fromJson(userData);
    if (accessToken is! String ||
        accessToken.isEmpty ||
        refreshToken is! String ||
        refreshToken.isEmpty ||
        user.id.isEmpty ||
        user.name.isEmpty ||
        user.email.isEmpty) {
      throw const ApiException(
        'MFA succeeded, but the API did not return a complete native session.',
      );
    }
    return AuthSession(
      user: user,
      accessToken: accessToken,
      refreshToken: refreshToken,
      backupCodes: (json['backupCodes'] as List? ?? const [])
          .whereType<String>()
          .toList(growable: false),
    );
  }
}

class AssignedExam {
  const AssignedExam({
    required this.id,
    required this.name,
    required this.startDateTime,
    required this.endDateTime,
    required this.duration,
    required this.status,
    required this.allowResume,
    this.subject,
    this.examType,
    this.timeZone,
    this.questionCount = 0,
    this.totalMarks = 0,
    this.attemptsRemaining,
    this.maxViolations = 3,
  });

  final String id;
  final String name;
  final String startDateTime;
  final String endDateTime;
  final int duration;
  final String status;
  final bool allowResume;
  final String? subject;
  final String? examType;
  final String? timeZone;
  final int questionCount;
  final num totalMarks;
  final int? attemptsRemaining;
  final int maxViolations;

  factory AssignedExam.fromJson(Map<String, dynamic> json) => AssignedExam(
    id: _string(json['_id']),
    name: _string(json['mockTestName']),
    subject: json['subject']?.toString(),
    examType: json['examType']?.toString(),
    startDateTime: _string(json['startDateTime']),
    endDateTime: _string(json['endDateTime']),
    timeZone: json['timeZone']?.toString(),
    duration: _int(json['duration']),
    questionCount: _int(json['questionCount']),
    totalMarks: json['totalMarks'] is num ? json['totalMarks'] as num : 0,
    status: _string(json['status']),
    attemptsRemaining: json['attemptsRemaining'] is num
        ? (json['attemptsRemaining'] as num).toInt()
        : null,
    allowResume: json['allowResume'] == true,
    maxViolations: _int(json['maxViolations'], fallback: 3),
  );
}

class ExamQuestion {
  const ExamQuestion({
    required this.id,
    required this.text,
    required this.options,
    this.imageUrl,
    this.imageAltText,
    this.subject,
    this.chapter,
    this.marks = 1,
    this.negativeMarks = 0,
  });

  final String id;
  final String text;
  final List<String> options;
  final String? imageUrl;
  final String? imageAltText;
  final String? subject;
  final String? chapter;
  final num marks;
  final num negativeMarks;

  factory ExamQuestion.fromJson(Map<String, dynamic> json) => ExamQuestion(
    id: _string(json['_id']),
    text: _plainText(json['text']),
    options: (json['options'] as List? ?? const [])
        .map(_plainText)
        .toList(growable: false),
    imageUrl: _httpsUrl(json['imageUrl']?.toString()),
    imageAltText: json['imageAltText']?.toString(),
    subject: json['subject']?.toString(),
    chapter: json['chapter']?.toString(),
    marks: json['marks'] is num ? json['marks'] as num : 1,
    negativeMarks: json['negativeMarks'] is num
        ? json['negativeMarks'] as num
        : 0,
  );
}

class StartedExam {
  const StartedExam({
    required this.assignment,
    required this.attemptId,
    required this.startedAt,
    required this.questions,
    required this.answers,
    required this.resumed,
    required this.attemptNumber,
  });

  final AssignedExam assignment;
  final String attemptId;
  final String startedAt;
  final List<ExamQuestion> questions;
  final Map<String, int> answers;
  final bool resumed;
  final int attemptNumber;

  factory StartedExam.fromJson(Map<String, dynamic> json) {
    final assignment = AssignedExam.fromJson(
      Map<String, dynamic>.from(json['assignment'] as Map),
    );
    final attempt = Map<String, dynamic>.from(json['attempt'] as Map);
    final questions = (json['questions'] as List? ?? const [])
        .map(
          (item) =>
              ExamQuestion.fromJson(Map<String, dynamic>.from(item as Map)),
        )
        .toList(growable: false);
    final expectedIds = (attempt['questionIds'] as List? ?? const [])
        .map((id) => id.toString())
        .toList(growable: false);
    if (json['success'] != true ||
        attempt['_id'] is! String ||
        questions.length != expectedIds.length ||
        List.generate(questions.length, (index) => questions[index].id)
            .asMap()
            .entries
            .any((entry) => entry.value != expectedIds[entry.key])) {
      throw const ApiException(
        'The assigned exam questions could not be loaded completely. Please retry.',
      );
    }
    final answersJson = Map<String, dynamic>.from(
      attempt['answers'] as Map? ?? {},
    );
    return StartedExam(
      assignment: assignment,
      attemptId: attempt['_id'] as String,
      startedAt: _string(attempt['startedAt']),
      questions: questions,
      answers: answersJson.map(
        (key, value) => MapEntry(key, value is num ? value.toInt() : -1),
      )..removeWhere((key, value) => value < 0),
      resumed: json['resumed'] == true,
      attemptNumber: _int(attempt['attemptNumber'], fallback: 1),
    );
  }
}

class SubmittedExam {
  const SubmittedExam({this.score, this.totalMarks});

  final num? score;
  final num? totalMarks;

  factory SubmittedExam.fromJson(Map<String, dynamic> json) {
    if (json['success'] != true || json['attempt'] is! Map) {
      throw const ApiException(
        'The API did not confirm that your exam was submitted.',
      );
    }
    final result = json['result'] as Map?;
    return SubmittedExam(
      score: result?['score'] as num?,
      totalMarks: result?['totalMarks'] as num?,
    );
  }
}

class ApiClient {
  ApiClient({http.Client? client, String? apiOrigin})
    : _client = client ?? http.Client(),
      _apiBaseUri = _validateOrigin(apiOrigin ?? configuredApiOrigin);

  final http.Client _client;
  final Uri _apiBaseUri;
  String? _csrfToken;
  DateTime? _csrfIssuedAt;

  static Uri _validateOrigin(String configured) {
    final uri = Uri.tryParse(configured.trim());
    if (uri == null || !uri.hasAuthority || uri.host.isEmpty) {
      throw const ApiException(
        'EXPO_PUBLIC_API_URL must be a valid HTTPS URL.',
      );
    }
    const localHosts = {'localhost', '127.0.0.1', '10.0.2.2'};
    if (uri.scheme != 'https' &&
        !(kDebugMode &&
            uri.scheme == 'http' &&
            (localHosts.contains(uri.host) || _isPrivateIpv4(uri.host)))) {
      throw const ApiException('The CETNova API must use HTTPS.');
    }
    final basePath = uri.path.replaceFirst(RegExp(r'/+$'), '');
    final apiPath = basePath.endsWith('/api') ? basePath : '$basePath/api';
    return uri.replace(path: apiPath, query: null, fragment: null);
  }

  Uri _endpoint(String path) => _apiBaseUri.replace(
    path: '${_apiBaseUri.path}$path',
    query: null,
    fragment: null,
  );

  Future<MfaChallenge> login(
    String identifier,
    String password,
    bool rememberMe,
  ) async {
    final json = await _request(
      '/auth/login',
      method: 'POST',
      body: {
        'email': identifier,
        'password': password,
        'rememberMe': rememberMe,
        'nativeSession': true,
      },
    );
    return MfaChallenge.fromJson(json);
  }

  Future<AuthSession> verifyMfa(String challengeToken, String code) async {
    final json = await _request(
      '/auth/mfa/verify',
      method: 'POST',
      body: {
        'challengeToken': challengeToken,
        'code': code,
        'nativeSession': true,
      },
    );
    return AuthSession.fromJson(json);
  }

  Future<void> register(Map<String, Object?> input) async {
    final json = await _request('/auth/register', method: 'POST', body: input);
    if (json['success'] != true) {
      throw const ApiException(
        'The API did not confirm the registration request.',
      );
    }
  }

  Future<AuthUser> currentSession(String accessToken) async {
    final json = await _request('/auth/session', accessToken: accessToken);
    if (json['authenticated'] != true || json['user'] is! Map) {
      throw const ApiException(
        'The API did not return an authenticated session.',
      );
    }
    return AuthUser.fromJson(Map<String, dynamic>.from(json['user'] as Map));
  }

  Future<AuthSession> refreshSession(String refreshToken) async {
    final json = await _request(
      '/auth/refresh',
      method: 'POST',
      body: {'nativeSession': true, 'refreshToken': refreshToken},
    );
    return AuthSession.fromJson(json);
  }

  Future<void> logout(String accessToken, String refreshToken) async {
    await _request(
      '/auth/logout',
      method: 'POST',
      accessToken: accessToken,
      body: {'refreshToken': refreshToken},
    );
  }

  Future<AuthUser> resetPassword(String accessToken, String password) async {
    final json = await _request(
      '/users/reset-password',
      method: 'POST',
      accessToken: accessToken,
      body: {'newPassword': password},
    );
    if (json['success'] != true) {
      throw const ApiException('The API did not confirm the password update.');
    }
    return currentSession(accessToken);
  }

  Future<List<AssignedExam>> assignedExams(String accessToken) async {
    final json = await _request(
      '/student/mock-tests/assigned',
      accessToken: accessToken,
    );
    if (json['success'] != true || json['assignments'] is! List) {
      throw const ApiException('The API did not return assigned exams.');
    }
    return (json['assignments'] as List)
        .map(
          (item) =>
              AssignedExam.fromJson(Map<String, dynamic>.from(item as Map)),
        )
        .toList(growable: false);
  }

  Future<StartedExam> startExam(String assignmentId, String accessToken) async {
    final json = await _request(
      '/student/mock-tests/${Uri.encodeComponent(assignmentId)}/start',
      method: 'POST',
      accessToken: accessToken,
      body: const {},
    );
    return StartedExam.fromJson(json);
  }

  Future<void> saveExamProgress(
    String attemptId,
    Map<String, int> answers,
    int timeSpent,
    String accessToken,
  ) async {
    final json = await _request(
      '/student/mock-tests/attempts/${Uri.encodeComponent(attemptId)}/progress',
      method: 'PUT',
      accessToken: accessToken,
      body: {'answers': answers, 'timeSpent': timeSpent},
    );
    if (json['success'] != true) {
      throw const ApiException(
        'The API did not confirm that your exam progress was saved.',
      );
    }
  }

  Future<Map<String, dynamic>> reportIntegrityEvent(
    String attemptId,
    String eventId,
    String reason,
    Map<String, int> answers,
    String occurredAt,
    String accessToken,
  ) => _request(
    '/student/mock-tests/attempts/${Uri.encodeComponent(attemptId)}/integrity-event',
    method: 'POST',
    accessToken: accessToken,
    body: {
      'eventId': eventId,
      'reason': reason,
      'answers': answers,
      'occurredAt': occurredAt,
    },
  );

  Future<SubmittedExam> submitExam(
    String attemptId,
    Map<String, int> answers,
    int timeSpent,
    String accessToken,
  ) async {
    final json = await _request(
      '/student/mock-tests/attempts/${Uri.encodeComponent(attemptId)}/submit',
      method: 'POST',
      accessToken: accessToken,
      body: {'answers': answers, 'timeSpent': timeSpent},
    );
    return SubmittedExam.fromJson(json);
  }

  Future<Map<String, dynamic>> _request(
    String path, {
    String method = 'GET',
    String? accessToken,
    Object? body,
  }) async {
    final headers = <String, String>{'Accept': 'application/json'};
    if (body != null) headers['Content-Type'] = 'application/json';
    if (accessToken != null) headers['Authorization'] = 'Bearer $accessToken';
    if (method != 'GET' && method != 'HEAD') {
      headers['X-CSRF-Token'] = await _csrf();
    }
    final request = http.Request(method, _endpoint(path))
      ..headers.addAll(headers)
      ..followRedirects = false;
    if (body != null) request.body = jsonEncode(body);
    try {
      final streamed = await _client
          .send(request)
          .timeout(const Duration(seconds: 15));
      final response = await http.Response.fromStream(streamed)
          .timeout(const Duration(seconds: 15));
      final payload = _decodeResponse(response);
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw ApiException(
          _text(payload['message']) ??
              'The request failed (${response.statusCode}).',
          statusCode: response.statusCode,
          code: _text(payload['code']),
        );
      }
      return payload;
    } on TimeoutException {
      throw const ApiException(
        'The request timed out. Check your connection and try again.',
      );
    } on ApiException {
      rethrow;
    } on http.ClientException catch (error) {
      throw ApiException('Could not connect to CETNova: ${error.message}');
    } catch (error) {
      throw ApiException('Could not connect to CETNova: $error');
    }
  }

  Future<String> _csrf() async {
    final issuedAt = _csrfIssuedAt;
    if (_csrfToken != null &&
        issuedAt != null &&
        DateTime.now().difference(issuedAt) < const Duration(minutes: 119)) {
      return _csrfToken!;
    }
    try {
      final response = await _client
          .get(
            _endpoint('/auth/csrf'),
            headers: const {'Accept': 'application/json'},
          )
          .timeout(const Duration(seconds: 15));
      final json = _decodeResponse(response);
      if (response.statusCode < 200 ||
          response.statusCode >= 300 ||
          json['csrfToken'] is! String ||
          !_isFreshCsrf(json['csrfToken'] as String)) {
        throw ApiException(
          _text(json['message']) ?? 'Unable to prepare a secure request.',
          statusCode: response.statusCode,
        );
      }
      _csrfToken = json['csrfToken'] as String;
      _csrfIssuedAt = DateTime.now();
      return _csrfToken!;
    } on TimeoutException {
      throw const ApiException(
        'The request timed out. Check your connection and try again.',
      );
    } on ApiException {
      rethrow;
    } catch (error) {
      throw ApiException('Could not connect to CETNova: $error');
    }
  }

  static bool _isFreshCsrf(String token) {
    final milliseconds = int.tryParse(token.split('.').first);
    if (milliseconds == null) return false;
    final issuedAt = DateTime.fromMillisecondsSinceEpoch(milliseconds);
    final now = DateTime.now();
    return !issuedAt.isAfter(now.add(const Duration(minutes: 1))) &&
        now.difference(issuedAt) < const Duration(minutes: 119);
  }

  static Map<String, dynamic> _decodeResponse(http.Response response) {
    try {
      final value = jsonDecode(response.body);
      if (value is Map<String, dynamic>) return value;
      throw const FormatException('Expected an object response.');
    } on FormatException {
      throw ApiException(
        'The CETNova API returned an invalid response.',
        statusCode: response.statusCode,
      );
    }
  }
}

String _string(Object? value) => value?.toString() ?? '';

int _int(Object? value, {int fallback = 0}) =>
    value is num ? value.toInt() : fallback;

String? _text(Object? value) => value is String ? value : null;

String? _httpsUrl(String? value) {
  final uri = value == null ? null : Uri.tryParse(value);
  return uri != null && uri.scheme == 'https' ? value : null;
}

bool _isPrivateIpv4(String hostname) {
  final parts = hostname.split('.');
  if (parts.length != 4) return false;
  final octets = parts.map(int.tryParse).toList();
  if (octets.any((octet) => octet == null || octet < 0 || octet > 255)) {
    return false;
  }
  final first = octets[0]!;
  final second = octets[1]!;
  return first == 10 ||
      first == 192 && second == 168 ||
      first == 172 && second >= 16 && second <= 31;
}

String _plainText(Object? value) {
  if (value is num) return value.toString();
  if (value is Map) return _plainText(value['text']);
  if (value is! String) return '';
  return value
      .replaceAll(
        RegExp(
          r'<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?</\1>',
          caseSensitive: false,
        ),
        '',
      )
      .replaceAll(
        RegExp(r'<br\s*/?>|</(p|div|li|h[1-6])>', caseSensitive: false),
        '\n',
      )
      .replaceAll(RegExp(r'<[^>]+>'), '')
      .replaceAll('&nbsp;', ' ')
      .replaceAll('&amp;', '&')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&quot;', '"')
      .replaceAll('&#39;', "'")
      .trim();
}
