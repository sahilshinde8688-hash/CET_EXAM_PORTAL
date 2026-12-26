import 'dart:convert';

import 'package:flutter/widgets.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../data/api_client.dart';

enum AuthStatus {
  loading,
  restoreError,
  signedOut,
  authenticating,
  mfaRequired,
  signedIn,
}

class AuthController extends ChangeNotifier {
  AuthController({
    required this._api,
    FlutterSecureStorage? storage,
  }) : _storage = storage ?? const FlutterSecureStorage();

  static const _sessionKey = 'cetnova.native-session.v1';
  final ApiClient _api;
  final FlutterSecureStorage _storage;

  AuthStatus status = AuthStatus.loading;
  AuthUser? user;
  MfaChallenge? challenge;
  List<String> recoveryCodes = const [];
  String? restoreError;
  bool _rememberSession = false;
  bool _loginInFlight = false;
  bool _mfaInFlight = false;
  AuthSession? _session;
  Future<AuthSession>? _refreshInFlight;

  Future<void> restoreSession() async {
    status = AuthStatus.loading;
    restoreError = null;
    notifyListeners();
    try {
      final saved = await _storage.read(key: _sessionKey);
      if (saved == null) {
        _setSignedOut();
        return;
      }
      final parsed = jsonDecode(saved);
      if (parsed is! Map ||
          parsed['accessToken'] is! String ||
          parsed['refreshToken'] is! String) {
        await _storage.delete(key: _sessionKey);
        _setSignedOut();
        return;
      }
      final tokens = Map<String, dynamic>.from(parsed);
      _rememberSession = true;
      try {
        user = await _api.currentSession(tokens['accessToken'] as String);
        _session = AuthSession(
          user: user!,
          accessToken: tokens['accessToken'] as String,
          refreshToken: tokens['refreshToken'] as String,
        );
        status = AuthStatus.signedIn;
        notifyListeners();
        return;
      } on ApiException catch (error) {
        if (!_unauthorized(error)) rethrow;
      }
      final refreshed = await _api.refreshSession(
        tokens['refreshToken'] as String,
      );
      user = await _api.currentSession(refreshed.accessToken);
      _session = AuthSession(
        user: user!,
        accessToken: refreshed.accessToken,
        refreshToken: refreshed.refreshToken,
      );
      await _writeSession(_session!);
      status = AuthStatus.signedIn;
      notifyListeners();
    } on ApiException catch (error) {
      if (_unauthorized(error)) {
        await _storage.delete(key: _sessionKey);
        _setSignedOut();
        return;
      }
      restoreError = error.message;
      status = AuthStatus.restoreError;
      notifyListeners();
    } catch (error) {
      restoreError = error.toString();
      status = AuthStatus.restoreError;
      notifyListeners();
    }
  }

  Future<void> beginLogin(
    String identifier,
    String password,
    bool rememberMe,
  ) async {
    if (_loginInFlight) return;
    _loginInFlight = true;
    challenge = null;
    recoveryCodes = const [];
    _rememberSession = false;
    status = AuthStatus.authenticating;
    restoreError = null;
    notifyListeners();
    try {
      challenge = await _api.login(identifier, password, rememberMe);
      _rememberSession = rememberMe;
      status = AuthStatus.mfaRequired;
      notifyListeners();
    } catch (_) {
      _setSignedOut();
      rethrow;
    } finally {
      _loginInFlight = false;
    }
  }

  Future<void> verifyMfa(String code) async {
    final activeChallenge = challenge;
    if (activeChallenge == null) {
      throw const ApiException(
        'Your verification request expired. Please sign in again.',
      );
    }
    if (_mfaInFlight) return;
    _mfaInFlight = true;
    notifyListeners();
    try {
      final result = await _api.verifyMfa(activeChallenge.challengeToken, code);
      if (_rememberSession) {
        try {
          await _writeSession(result);
        } catch (error) {
          try {
            await _api.logout(result.accessToken, result.refreshToken);
          } catch (revokeError) {
            throw ApiException(
              'Secure session storage failed ($error), and the server could not confirm logout ($revokeError).',
            );
          }
          throw ApiException(
            'Secure session storage failed ($error). The new server session was revoked.',
          );
        }
      }
      _session = result;
      user = result.user;
      challenge = null;
      _rememberSession = false;
      recoveryCodes = result.backupCodes;
      status = AuthStatus.signedIn;
      notifyListeners();
    } finally {
      _mfaInFlight = false;
    }
  }

  Future<void> register(Map<String, Object?> input) => _api.register(input);

  void clearChallenge() {
    challenge = null;
    _rememberSession = false;
    status = AuthStatus.signedOut;
    notifyListeners();
  }

  void clearRecoveryCodes() {
    recoveryCodes = const [];
    notifyListeners();
  }

  Future<void> resetPassword(String password) async {
    final active = _session;
    if (active == null) {
      throw const ApiException('Your session expired. Please sign in again.');
    }
    user = await _api.resetPassword(active.accessToken, password);
    notifyListeners();
  }

  Future<void> logout() async {
    final current = _session;
    await _storage.delete(key: _sessionKey);
    _setSignedOut();
    if (current != null) {
      try {
        await _api.logout(current.accessToken, current.refreshToken);
      } catch (error) {
        throw ApiException(
          'You are signed out on this device, but server-side session revocation was not confirmed: $error',
        );
      }
    }
  }

  Future<T> withAccessToken<T>(
    Future<T> Function(String accessToken) operation,
  ) async {
    final current = _session;
    if (current == null) {
      throw const ApiException('Your session expired. Please sign in again.');
    }
    try {
      return await operation(current.accessToken);
    } on ApiException catch (error) {
      if (!_unauthorized(error)) rethrow;
    }
    try {
      final refreshed = await (_refreshInFlight ??= _api.refreshSession(
        current.refreshToken,
      ));
      final next = AuthSession(
        user: refreshed.user,
        accessToken: refreshed.accessToken,
        refreshToken: refreshed.refreshToken,
      );
      if (_rememberSession) await _writeSession(next);
      _session = next;
      user = next.user;
      notifyListeners();
      return await operation(next.accessToken);
    } on ApiException catch (error) {
      if (_unauthorized(error)) {
        await _storage.delete(key: _sessionKey);
        _setSignedOut();
        throw const ApiException('Your session expired. Please sign in again.');
      }
      rethrow;
    } finally {
      _refreshInFlight = null;
    }
  }

  Future<void> _writeSession(AuthSession session) => _storage.write(
    key: _sessionKey,
    value: jsonEncode({
      'accessToken': session.accessToken,
      'refreshToken': session.refreshToken,
    }),
  );

  void _setSignedOut() {
    _session = null;
    user = null;
    challenge = null;
    recoveryCodes = const [];
    _rememberSession = false;
    status = AuthStatus.signedOut;
    notifyListeners();
  }

  static bool _unauthorized(ApiException error) =>
      error.statusCode == 401 || error.statusCode == 403;
}

class AuthScope extends InheritedNotifier<AuthController> {
  const AuthScope({
    required AuthController controller,
    required super.child,
    super.key,
  }) : super(notifier: controller);

  static AuthController of(BuildContext context) {
    final scope = context.dependOnInheritedWidgetOfExactType<AuthScope>();
    assert(scope != null, 'AuthScope is missing from the widget tree.');
    return scope!.notifier!;
  }
}
