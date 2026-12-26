import 'dart:convert';

import 'package:flutter/material.dart';

import '../auth/auth_controller.dart';
import '../data/api_client.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _identifier = TextEditingController();
  final _password = TextEditingController();
  bool _remember = true;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _identifier.addListener(_refresh);
    _password.addListener(_refresh);
  }

  void _refresh() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _identifier.removeListener(_refresh);
    _password.removeListener(_refresh);
    _identifier.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await AuthScope.of(context)
          .beginLogin(_identifier.text.trim(), _password.text, _remember);
    } catch (error) {
      if (mounted) setState(() => _error = _errorText(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => AuthLayout(
    title: 'Welcome back',
    description: 'Sign in to your CETNova student account.',
    children: [
      if (_error != null) ErrorCard(message: _error!),
      AuthField(
        controller: _identifier,
        label: 'Email or student ID',
        keyboardType: TextInputType.emailAddress,
        textInputAction: TextInputAction.next,
      ),
      AuthField(
        controller: _password,
        label: 'Password',
        obscureText: true,
        textInputAction: TextInputAction.done,
        onSubmitted: (_) => _submit(),
      ),
      CheckboxListTile(
        contentPadding: EdgeInsets.zero,
        value: _remember,
        onChanged: _busy
            ? null
            : (value) => setState(() => _remember = value ?? false),
        title: const Text('Keep me signed in on this device'),
        controlAffinity: ListTileControlAffinity.leading,
      ),
      PrimaryButton(
        label: 'Continue',
        busy: _busy,
        onPressed: _identifier.text.trim().isEmpty || _password.text.isEmpty
            ? null
            : _submit,
      ),
      const NoticeCard(
        message: 'After your password is verified, CETNova will ask for your authenticator code.',
      ),
      TextButton(
        onPressed: () => Navigator.of(context).push(
          MaterialPageRoute<void>(builder: (_) => const RegistrationScreen()),
        ),
        child: const Text('New to CETNova? Request an account'),
      ),
      const Text(
        'Forgot your password? Check your email for “CET Nova Credentials” or contact your learning center.',
        textAlign: TextAlign.center,
      ),
    ],
  );
}

class MfaScreen extends StatefulWidget {
  const MfaScreen({super.key});

  @override
  State<MfaScreen> createState() => _MfaScreenState();
}

class _MfaScreenState extends State<MfaScreen> {
  final _code = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  Future<void> _verify() async {
    final code = _code.text.trim();
    if (code.isEmpty) {
      setState(
        () => _error = 'Enter your authenticator code or a recovery code.',
      );
      return;
    }
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await AuthScope.of(context).verifyMfa(code);
    } catch (error) {
      if (mounted) setState(() => _error = _errorText(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = AuthScope.of(context);
    final challenge = auth.challenge;
    if (challenge == null) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    return AuthLayout(
      title: challenge.setupRequired
          ? 'Set up your authenticator'
          : 'Verify your sign-in',
      description: challenge.setupRequired
          ? 'Add CETNova to an authenticator app, then enter the code it generates.'
          : 'Enter the current code from your authenticator app, or use a saved recovery code.',
      icon: Icons.security_outlined,
      children: [
        if (challenge.setupRequired &&
            challenge.qrCodeDataUrl?.startsWith('data:image/') == true)
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                children: [
                  const Text('Scan this QR code'),
                  const SizedBox(height: 12),
                  Image.memory(
                    base64Decode(challenge.qrCodeDataUrl!.split(',').last),
                    width: 220,
                    height: 220,
                    errorBuilder: (_, _, _) => const Text(
                      'The authenticator QR code could not be displayed.',
                    ),
                  ),
                  if (challenge.manualSecret != null)
                    SelectableText('Setup key: ${challenge.manualSecret}'),
                ],
              ),
            ),
          ),
        if (_error != null) ErrorCard(message: _error!),
        AuthField(
          controller: _code,
          label: challenge.setupRequired
              ? '6-digit authenticator code'
              : 'Authenticator or recovery code',
          textCapitalization: TextCapitalization.characters,
          textInputAction: TextInputAction.done,
          onSubmitted: (_) => _verify(),
        ),
        PrimaryButton(
          label: 'Verify and continue',
          busy: _busy,
          onPressed: _verify,
        ),
        TextButton(
          onPressed: _busy ? null : AuthScope.of(context).clearChallenge,
          child: const Text('Cancel and return to sign in'),
        ),
      ],
    );
  }
}

class RecoveryCodesScreen extends StatelessWidget {
  const RecoveryCodesScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final auth = AuthScope.of(context);
    return AuthLayout(
      title: 'Save your recovery codes',
      description: 'These one-time codes can help you sign in if you lose access to your authenticator.',
      children: [
        const NoticeCard(
          message: 'Store these codes somewhere private and safe. They are shown only once and cannot be recovered in the app.',
        ),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Wrap(
              spacing: 10,
              runSpacing: 10,
              alignment: WrapAlignment.center,
              children: auth.recoveryCodes
                  .map((code) => SelectableText(code))
                  .toList(),
            ),
          ),
        ),
        PrimaryButton(
          label: "I've saved my codes",
          onPressed: () {
            auth.clearRecoveryCodes();
          },
        ),
      ],
    );
  }
}

class ResetPasswordScreen extends StatefulWidget {
  const ResetPasswordScreen({super.key});

  @override
  State<ResetPasswordScreen> createState() => _ResetPasswordScreenState();
}

class _ResetPasswordScreenState extends State<ResetPasswordScreen> {
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _password.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_password.text.length < 6) {
      setState(() => _error = 'Password must be at least 6 characters.');
      return;
    }
    if (_password.text != _confirm.text) {
      setState(() => _error = 'Passwords do not match.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await AuthScope.of(context).resetPassword(_password.text);
    } catch (error) {
      if (mounted) setState(() => _error = _errorText(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => AuthLayout(
    title: 'Set a new password',
    description:
        'Your account requires a password change before you can continue.',
    children: [
      const NoticeCard(
        message: 'Choose a password with at least 6 characters. Your password is sent only to the existing CETNova API over HTTPS.',
      ),
      if (_error != null) ErrorCard(message: _error!),
      AuthField(
        controller: _password,
        label: 'New password',
        obscureText: true,
      ),
      AuthField(
        controller: _confirm,
        label: 'Confirm new password',
        obscureText: true,
        textInputAction: TextInputAction.done,
        onSubmitted: (_) => _save(),
      ),
      PrimaryButton(label: 'Update password', busy: _busy, onPressed: _save),
    ],
  );
}

class RegistrationScreen extends StatefulWidget {
  const RegistrationScreen({super.key});

  @override
  State<RegistrationScreen> createState() => _RegistrationScreenState();
}

class _RegistrationScreenState extends State<RegistrationScreen> {
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _phone = TextEditingController();
  String? _branch;
  int? _batch;
  String? _classLevel;
  bool _busy = false;
  bool _submitted = false;
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    _email.dispose();
    _phone.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_name.text.trim().isEmpty ||
        _email.text.trim().isEmpty ||
        _phone.text.trim().isEmpty ||
        _branch == null ||
        _batch == null ||
        _classLevel == null) {
      setState(
        () => _error = 'Complete all required fields before submitting.',
      );
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await AuthScope.of(context).register({
        'name': _name.text.trim(),
        'email': _email.text.trim(),
        'phone': _phone.text.trim(),
        'branch': _branch!,
        'batch': _batch!,
        'classLevel': _classLevel!,
      });
      if (mounted) setState(() => _submitted = true);
    } catch (error) {
      if (mounted) setState(() => _error = _errorText(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_submitted) {
      return AuthLayout(
        title: 'Request received',
        description: 'Your CETNova account request has been submitted.',
        children: [
          const NoticeCard(
            message: 'Your account is pending administrator approval. Check your email for credentials once the center approves your request.',
          ),
          TextButton(
            onPressed: () => Navigator.of(context).pop(),
            child: const Text('Return to sign in'),
          ),
        ],
      );
    }
    return AuthLayout(
      title: 'Request an account',
      description: 'Create a student account request for your learning center.',
      children: [
        if (_error != null) ErrorCard(message: _error!),
        AuthField(controller: _name, label: 'Full name'),
        AuthField(
          controller: _email,
          label: 'Email address',
          keyboardType: TextInputType.emailAddress,
        ),
        AuthField(
          controller: _phone,
          label: 'Phone number',
          keyboardType: TextInputType.phone,
        ),
        const SizedBox(height: 12),
        const Text('Learning center'),
        Wrap(
          spacing: 8,
          children: ['Byculla', 'Worli', 'Prabhadevi']
              .map(
                (value) => ChoiceChip(
                  label: Text(value),
                  selected: _branch == value,
                  onSelected: (_) => setState(() => _branch = value),
                ),
              )
              .toList(),
        ),
        const SizedBox(height: 12),
        const Text('Academic batch'),
        Wrap(
          spacing: 8,
          children: [1, 2]
              .map(
                (value) => ChoiceChip(
                  label: Text('Batch $value'),
                  selected: _batch == value,
                  onSelected: (_) => setState(() => _batch = value),
                ),
              )
              .toList(),
        ),
        const SizedBox(height: 12),
        const Text('Class'),
        Wrap(
          spacing: 8,
          children: ['Class 11', 'Class 12']
              .map(
                (value) => ChoiceChip(
                  label: Text(value),
                  selected: _classLevel == value,
                  onSelected: (_) => setState(() => _classLevel = value),
                ),
              )
              .toList(),
        ),
        PrimaryButton(
          label: 'Submit account request',
          busy: _busy,
          onPressed: _submit,
        ),
        const NoticeCard(
          message: 'Account requests remain pending until approved by your CETNova administrator.',
        ),
      ],
    );
  }
}

class AuthLayout extends StatelessWidget {
  const AuthLayout({
    required this.title,
    required this.description,
    required this.children,
    this.icon = Icons.school_outlined,
    super.key,
  });

  final String title;
  final String description;
  final List<Widget> children;
  final IconData icon;

  @override
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 480),
          child: ListView(
            padding: const EdgeInsets.all(24),
            shrinkWrap: true,
            children: [
              Row(
                children: [
                  CircleAvatar(
                    backgroundColor: Theme.of(context).colorScheme.primary,
                    foregroundColor: Theme.of(context).colorScheme.onPrimary,
                    child: Icon(icon),
                  ),
                  const SizedBox(width: 12),
                  Text.rich(
                    TextSpan(
                      style: const TextStyle(
                        fontSize: 21,
                        fontWeight: FontWeight.w900,
                        color: Color(0xFF172235),
                      ),
                      children: [
                        const TextSpan(text: 'CET'),
                        TextSpan(
                          text: 'Nova',
                          style: TextStyle(
                            color: Theme.of(context).colorScheme.primary,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 26),
              Text(title, style: Theme.of(context).textTheme.headlineMedium),
              const SizedBox(height: 8),
              Text(description),
              const SizedBox(height: 22),
              ...children,
            ],
          ),
        ),
      ),
    ),
  );
}

class AuthField extends StatelessWidget {
  const AuthField({
    required this.controller,
    required this.label,
    this.keyboardType,
    this.obscureText = false,
    this.textCapitalization = TextCapitalization.none,
    this.textInputAction,
    this.onSubmitted,
    super.key,
  });

  final TextEditingController controller;
  final String label;
  final TextInputType? keyboardType;
  final bool obscureText;
  final TextCapitalization textCapitalization;
  final TextInputAction? textInputAction;
  final ValueChanged<String>? onSubmitted;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 14),
    child: TextField(
      controller: controller,
      decoration: InputDecoration(labelText: label),
      keyboardType: keyboardType,
      obscureText: obscureText,
      textCapitalization: textCapitalization,
      textInputAction: textInputAction,
      autocorrect: false,
      onSubmitted: onSubmitted,
    ),
  );
}

class PrimaryButton extends StatelessWidget {
  const PrimaryButton({
    required this.label,
    required this.onPressed,
    this.busy = false,
    super.key,
  });

  final String label;
  final VoidCallback? onPressed;
  final bool busy;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 8),
    child: FilledButton(
      onPressed: busy ? null : onPressed,
      child: busy
          ? const SizedBox(
              width: 20,
              height: 20,
              child: CircularProgressIndicator(strokeWidth: 2),
            )
          : Text(label),
    ),
  );
}

class ErrorCard extends StatelessWidget {
  const ErrorCard({required this.message, super.key});

  final String message;

  @override
  Widget build(BuildContext context) => Card(
    color: Theme.of(context).colorScheme.errorContainer,
    child: Padding(
      padding: const EdgeInsets.all(12),
      child: Row(
        children: [
          Icon(Icons.error_outline, color: Theme.of(context).colorScheme.error),
          const SizedBox(width: 10),
          Expanded(child: Text(message)),
        ],
      ),
    ),
  );
}

class NoticeCard extends StatelessWidget {
  const NoticeCard({required this.message, super.key});

  final String message;

  @override
  Widget build(BuildContext context) => Card(
    child: Padding(padding: const EdgeInsets.all(14), child: Text(message)),
  );
}

String _errorText(Object error) =>
    error is ApiException ? error.message : 'An unexpected error occurred.';
