import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/material.dart';
import 'package:flutter_math_fork/flutter_math.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../auth/auth_controller.dart';
import '../auth/auth_screens.dart';
import '../data/api_client.dart';
import '../data/api_scope.dart';
import 'exam_security.dart';

enum _QuestionStatus {
  answered,
  marked,
  notAnswered,
  answeredMarked,
  notVisited,
}

class ExamScreen extends StatefulWidget {
  const ExamScreen({required this.assignment, super.key});

  final AssignedExam assignment;

  @override
  State<ExamScreen> createState() => _ExamScreenState();
}

class _ExamScreenState extends State<ExamScreen> with WidgetsBindingObserver {
  static const _questionStatusPrefix = 'cetnova.exam-question-state.v1.';
  static const _integrityQueuePrefix = 'cetnova.exam-integrity-queue.v1.';
  static const _allowedReasons = {
    'app_background',
    'app_foreground',
    'system_ui_visible',
    'screenshot_detected',
    'screen_recording_detected',
    'screen_recording_stopped',
    'network_disconnected',
    'network_reconnected',
    'unexpected_exam_exit',
  };
  static const _storage = FlutterSecureStorage();

  StartedExam? _exam;
  final Map<String, int> _answers = {};
  final Set<String> _visited = {};
  final Set<String> _reviewed = {};
  int _currentIndex = 0;
  int _remainingSeconds = 0;
  bool _loading = true;
  bool _submitting = false;
  bool _submitted = false;
  bool _kioskLocked = false;
  bool _questionStatusRestored = false;
  bool _backgrounded = false;
  bool _networkDisconnected = false;
  bool _largeText = false;
  String _saveState = 'idle';
  String? _error;
  String? _saveError;
  String? _monitorError;
  String? _submitError;
  String? _subject;
  Map<String, dynamic>? _violation;
  List<Map<String, dynamic>> _pendingEvents = [];
  Timer? _timer;
  Timer? _autosaveTimer;
  Timer? _debounce;
  Future<void> _saveQueue = Future<void>.value();
  Future<void> _integrityQueue = Future<void>.value();
  StreamSubscription<String>? _securitySubscription;
  StreamSubscription<List<ConnectivityResult>>? _networkSubscription;
  int _serverViolationCount = 0;
  bool _saveInProgress = false;
  bool _integrityInProgress = false;
  late AuthController _auth;
  late ApiClient _api;
  bool _dependenciesRead = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_dependenciesRead) return;
    _auth = AuthScope.of(context);
    _api = ApiScope.of(context);
    _dependenciesRead = true;
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _loadExam();
    _networkSubscription = Connectivity().onConnectivityChanged.listen(
      _onConnectivityChanged,
    );
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    _autosaveTimer?.cancel();
    _debounce?.cancel();
    _securitySubscription?.cancel();
    _networkSubscription?.cancel();
    if (!_submitted &&
        WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed) {
      unawaited(_reportIntegrityEvent('unexpected_exam_exit'));
    }
    if (_exam == null) unawaited(ExamSecurity.stopExam(locked: _kioskLocked));
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (_exam == null || _submitted) return;
    if (state == AppLifecycleState.paused && !_backgrounded) {
      _backgrounded = true;
      unawaited(_reportIntegrityEvent('app_background'));
    } else if (state == AppLifecycleState.resumed && _backgrounded) {
      _backgrounded = false;
      unawaited(_reportIntegrityEvent('app_foreground'));
      unawaited(
        ExamSecurity.restoreSystemBars().catchError((Object error) {
          if (mounted) {
            setState(
              () => _monitorError = 'Fullscreen could not be restored: $error',
            );
          }
        }),
      );
      if (_pendingEvents.isNotEmpty) unawaited(_flushIntegrityEvents());
    }
  }

  Future<void> _loadExam() async {
    try {
      _kioskLocked = await ExamSecurity.startExam();
      final started = await _auth.withAccessToken(
        (token) => _api.startExam(widget.assignment.id, token),
      );
      final storedEvents = await _storage.read(
        key: '$_integrityQueuePrefix${started.attemptId}',
      );
      if (storedEvents != null) {
        final parsed = jsonDecode(storedEvents);
        if (parsed is! List ||
            parsed.any(
              (event) =>
                  event is! Map ||
                  event['eventId'] is! String ||
                  !_allowedReasons.contains(event['reason']) ||
                  event['answers'] is! Map ||
                  event['occurredAt'] is! String,
            )) {
          throw const FormatException(
            'Saved exam security events have an unsupported format.',
          );
        }
        _pendingEvents = parsed
            .map((event) => Map<String, dynamic>.from(event as Map))
            .toList();
      }

      _exam = started;
      _answers.addAll(started.answers);
      _visited.addAll(started.answers.keys);
      _subject =
          _subjectFor(started.questions.firstOrNull?.subject) ??
          _subjectFor(started.assignment.subject) ??
          'Physics';
      await _restoreQuestionState();
      if (started.questions.isNotEmpty) {
        _visited.add(started.questions[_currentIndex].id);
      }
      _setRemainingTime();
      _timer = Timer.periodic(const Duration(seconds: 1), (_) => _tick());
      _autosaveTimer = Timer.periodic(
        const Duration(seconds: 15),
        (_) => _saveProgress(),
      );
      _securitySubscription = ExamSecurity.events.listen((reason) {
        if (_allowedReasons.contains(reason)) {
          unawaited(_reportIntegrityEvent(reason));
        }
      });
      if (_pendingEvents.isNotEmpty) unawaited(_flushIntegrityEvents());
      if (started.resumed) unawaited(_reportIntegrityEvent('app_foreground'));
      if (mounted) setState(() => _loading = false);
    } catch (error) {
      var message = error.toString();
      try {
        await ExamSecurity.stopExam(locked: _kioskLocked);
      } catch (unlockError) {
        message = '$message Exam mode could not be released: $unlockError';
      }
      if (mounted) {
        setState(() {
          _error = message;
          _loading = false;
        });
      }
    }
  }

  Future<void> _restoreQuestionState() async {
    final exam = _exam;
    if (exam == null) return;
    try {
      final stored = await _storage.read(
        key: '$_questionStatusPrefix${exam.attemptId}',
      );
      if (stored == null) return;
      final json = jsonDecode(stored);
      if (json is! Map ||
          json['version'] != 1 ||
          json['visited'] is! List ||
          json['reviewed'] is! List) {
        throw const FormatException(
          'Saved question status data has an unsupported format.',
        );
      }
      final ids = exam.questions.map((question) => question.id).toSet();
      final visited = (json['visited'] as List).whereType<String>().toSet();
      final reviewed = (json['reviewed'] as List).whereType<String>().toSet();
      if (!ids.containsAll(visited) || !ids.containsAll(reviewed)) {
        throw const FormatException(
          'Saved question status data is incomplete.',
        );
      }
      _visited.addAll(visited);
      _reviewed.addAll(reviewed);
      final currentId = json['currentQuestionId'];
      if (currentId is String) {
        final index = exam.questions.indexWhere(
          (question) => question.id == currentId,
        );
        if (index >= 0) _currentIndex = index;
      }
    } catch (error) {
      _monitorError = 'Question status could not be restored: $error';
    } finally {
      _questionStatusRestored = true;
      _saveQuestionState();
    }
  }

  void _saveQuestionState() {
    final exam = _exam;
    if (exam == null ||
        !_questionStatusRestored ||
        exam.questions.isEmpty) {
      return;
    }
    final request = _storage.write(
      key: '$_questionStatusPrefix${exam.attemptId}',
      value: jsonEncode({
        'version': 1,
        'visited': _visited.toList(),
        'reviewed': _reviewed.toList(),
        'currentQuestionId': exam.questions[_currentIndex].id,
      }),
    );
    unawaited(
      request.catchError((Object error) {
        if (mounted) {
          setState(
            () => _monitorError = 'Question status could not be saved: $error',
          );
        }
      }),
    );
  }

  void _setRemainingTime() {
    final exam = _exam;
    if (exam == null) return;
    final startedAt = DateTime.tryParse(exam.startedAt);
    final assignmentDeadline = DateTime.tryParse(exam.assignment.endDateTime);
    if (startedAt == null || assignmentDeadline == null) {
      _remainingSeconds = 0;
      return;
    }
    final attemptDeadline = startedAt.add(
      Duration(minutes: exam.assignment.duration),
    );
    final deadline = attemptDeadline.isBefore(assignmentDeadline)
        ? attemptDeadline
        : assignmentDeadline;
    _remainingSeconds = max(0, deadline.difference(DateTime.now()).inSeconds);
  }

  void _tick() {
    if (_submitted || _exam == null || !mounted) return;
    _setRemainingTime();
    setState(() {});
    if (_remainingSeconds == 0) unawaited(_finishSubmission());
  }

  void _onConnectivityChanged(List<ConnectivityResult> results) {
    final disconnected =
        results.isEmpty ||
        results.every((result) => result == ConnectivityResult.none);
    if (_networkDisconnected == disconnected || _exam == null || _submitted) {
      return;
    }
    _networkDisconnected = disconnected;
    unawaited(
      _reportIntegrityEvent(
        disconnected ? 'network_disconnected' : 'network_reconnected',
      ),
    );
  }

  void _changeAnswer(int optionIndex) {
    final exam = _exam;
    if (exam == null || _submitting) return;
    final questionId = exam.questions[_currentIndex].id;
    setState(() {
      _answers[questionId] = optionIndex;
      _visited.add(questionId);
      _saveState = 'idle';
    });
    _saveQuestionState();
    _scheduleSave();
  }

  void _clearAnswer() {
    final exam = _exam;
    if (exam == null || _submitting) return;
    final questionId = exam.questions[_currentIndex].id;
    setState(() {
      _answers.remove(questionId);
      _saveState = 'idle';
    });
    _scheduleSave();
  }

  void _visitQuestion(int index) {
    final exam = _exam;
    if (exam == null || index < 0 || index >= exam.questions.length) return;
    setState(() {
      _currentIndex = index;
      _subject =
          _subjectFor(exam.questions[index].subject) ??
          _subjectFor(exam.assignment.subject) ??
          _subject;
      _visited.add(exam.questions[index].id);
    });
    _saveQuestionState();
  }

  void _toggleReview() {
    final exam = _exam;
    if (exam == null || _submitting) return;
    final id = exam.questions[_currentIndex].id;
    setState(() {
      _visited.add(id);
      if (!_reviewed.add(id)) _reviewed.remove(id);
    });
    _saveQuestionState();
  }

  void _scheduleSave() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 300), _saveProgress);
  }

  Future<void> _saveProgress() async {
    final exam = _exam;
    if (exam == null || _submitted || _submitting || _saveInProgress) return;
    _saveInProgress = true;
    final answers = Map<String, int>.from(_answers);
    final timeSpent = _elapsedSeconds();
    setState(() => _saveState = 'saving');
    final request = _saveQueue.then(
      (_) => _auth.withAccessToken(
        (token) =>
            _api.saveExamProgress(exam.attemptId, answers, timeSpent, token),
      ),
    );
    _saveQueue = request.then<void>((_) {}, onError: (Object _) {});
    try {
      await request;
      if (mounted) {
        setState(() {
          _saveState = 'saved';
          _saveError = null;
        });
      }
    } catch (error) {
      if (mounted) {
        setState(() {
          _saveState = 'error';
          _saveError = error.toString();
        });
      }
    } finally {
      _saveInProgress = false;
    }
  }

  int _elapsedSeconds() {
    final startedAt = DateTime.tryParse(_exam?.startedAt ?? '');
    return startedAt == null
        ? 0
        : max(0, DateTime.now().difference(startedAt).inSeconds);
  }

  Future<void> _reportIntegrityEvent(String reason) async {
    final exam = _exam;
    if (exam == null || _submitted || !_allowedReasons.contains(reason)) return;
    if (_isViolation(reason) && mounted) {
      final count = _serverViolationCount + 1;
      setState(() {
        _violation = {
          'count': count,
          'maxViolations': exam.assignment.maxViolations,
          'reason': reason,
          'autoSubmitted': false,
        };
      });
    }
    _pendingEvents.add({
      'eventId': _createEventId(),
      'reason': reason,
      'answers': Map<String, int>.from(_answers),
      'occurredAt': DateTime.now().toUtc().toIso8601String(),
    });
    await _flushIntegrityEvents();
  }

  Future<void> _flushIntegrityEvents() async {
    if (_integrityInProgress || _pendingEvents.isEmpty || _exam == null) return;
    _integrityInProgress = true;
    final exam = _exam!;
    final request = _integrityQueue.then((_) async {
      while (_pendingEvents.isNotEmpty && !_submitted) {
        final event = _pendingEvents.first;
        try {
          await _storage.write(
            key: '$_integrityQueuePrefix${exam.attemptId}',
            value: jsonEncode(_pendingEvents),
          );
        } catch (error) {
          if (mounted) {
            setState(
              () => _monitorError =
                  'Exam security events could not be saved locally: $error',
            );
          }
        }
        final response = await _auth.withAccessToken(
          (token) => _api.reportIntegrityEvent(
            exam.attemptId,
            event['eventId'] as String,
            event['reason'] as String,
            Map<String, int>.from(event['answers'] as Map),
            event['occurredAt'] as String,
            token,
          ),
        );
        if (response['success'] != true ||
            response['event'] is! Map ||
            response['violationCount'] is! int ||
            response['maxViolations'] is! int) {
          throw const ApiException(
            'The API did not confirm the exam integrity event.',
          );
        }
        _pendingEvents.removeAt(0);
        try {
          if (_pendingEvents.isEmpty) {
            await _storage.delete(
              key: '$_integrityQueuePrefix${exam.attemptId}',
            );
          } else {
            await _storage.write(
              key: '$_integrityQueuePrefix${exam.attemptId}',
              value: jsonEncode(_pendingEvents),
            );
          }
        } catch (error) {
          if (mounted) {
            setState(
              () => _monitorError =
                  'The exam security event queue could not be updated: $error',
            );
          }
        }
        _serverViolationCount = response['violationCount'] as int;
        final eventResponse = Map<String, dynamic>.from(
          response['event'] as Map,
        );
        if (eventResponse['violationNumber'] != null ||
            (event['reason'] == 'app_foreground' &&
                _serverViolationCount > 0)) {
          if (mounted) {
            setState(() {
              _violation = {
                'count': _serverViolationCount,
                'maxViolations': response['maxViolations'] as int,
                'reason': event['reason'],
                'autoSubmitted': response['autoSubmitted'] == true,
              };
            });
          }
        }
        if (response['autoSubmitted'] == true && !_submitted) {
          _pendingEvents.clear();
          await _storage.delete(key: '$_integrityQueuePrefix${exam.attemptId}');
          await _finishSubmission();
        }
      }
      if (mounted) setState(() => _monitorError = null);
    });
    _integrityQueue = request.then<void>(
      (_) {},
      onError: (Object error) {
        if (mounted) {
          setState(
            () => _monitorError =
                'The administrator could not be alerted: $error',
          );
        }
      },
    );
    try {
      await request;
    } catch (error) {
      if (mounted) {
        setState(
          () =>
              _monitorError = 'The administrator could not be alerted: $error',
        );
      }
    } finally {
      _integrityInProgress = false;
    }
  }

  Future<void> _finishSubmission() async {
    final exam = _exam;
    if (exam == null || _submitting || _submitted) return;
    _submitting = true;
    if (mounted) {
      setState(() {
        _submitError = null;
        _saveState = 'saving';
      });
    }
    try {
      await _saveQueue;
      final submitted = await _auth.withAccessToken(
        (token) => _api.submitExam(
          exam.attemptId,
          Map<String, int>.from(_answers),
          _elapsedSeconds(),
          token,
        ),
      );
      _submitted = true;
      if (mounted) {
        setState(() {
          _submittedExam = submitted;
          _saveState = 'saved';
        });
      }
      await ExamSecurity.stopExam(locked: _kioskLocked);
    } catch (error) {
      if (mounted) setState(() => _submitError = error.toString());
    } finally {
      _submitting = false;
      if (mounted) setState(() {});
    }
  }

  SubmittedExam? _submittedExam;

  Future<void> _confirmSubmit() async {
    final exam = _exam;
    if (exam == null || _submitting || _submitted) return;
    final answered = _answers.length;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('End Examination?'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Total questions: ${exam.questions.length}'),
            Text('Answered: $answered'),
            Text('Unanswered: ${exam.questions.length - answered}'),
            Text('Marked for review: ${_reviewed.length}'),
            Text(
              'Not visited: ${exam.questions.where((q) => !_visited.contains(q.id)).length}',
            ),
            if (_submitError != null) ...[
              const SizedBox(height: 8),
              Text(
                _submitError!,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            ],
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Return to Examination'),
          ),
          FilledButton(
            onPressed: _submitting ? null : () => Navigator.pop(context, true),
            child: Text(
              _submitError == null ? 'Confirm Submission' : 'Retry Submission',
            ),
          ),
        ],
      ),
    );
    if (confirmed == true) await _finishSubmission();
  }

  String _createEventId() {
    final random = Random.secure();
    final bytes = List<int>.generate(16, (_) => random.nextInt(256));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    final hex = bytes
        .map((byte) => byte.toRadixString(16).padLeft(2, '0'))
        .join();
    return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
  }

  bool _isViolation(String reason) => const {
    'app_background',
    'system_ui_visible',
    'screenshot_detected',
    'screen_recording_detected',
    'unexpected_exam_exit',
  }.contains(reason);

  _QuestionStatus _status(ExamQuestion question) {
    final answered = _answers.containsKey(question.id);
    final marked = _reviewed.contains(question.id);
    if (answered && marked) return _QuestionStatus.answeredMarked;
    if (marked) return _QuestionStatus.marked;
    if (answered) return _QuestionStatus.answered;
    if (_visited.contains(question.id)) return _QuestionStatus.notAnswered;
    return _QuestionStatus.notVisited;
  }

  List<String> _subjects(StartedExam exam) {
    final result = <String>[];
    for (final question in exam.questions) {
      final value =
          _subjectFor(question.subject) ??
          _subjectFor(exam.assignment.subject) ??
          'Other';
      if (!result.contains(value)) result.add(value);
    }
    return result;
  }

  String? _subjectFor(String? value) {
    final lower = value?.trim().toLowerCase();
    if (lower == null || lower.isEmpty) return null;
    if (lower.contains('physics')) return 'Physics';
    if (lower.contains('chem')) return 'Chemistry';
    if (lower.contains('math')) return 'Mathematics';
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final exam = _exam;
    if (_loading) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    if (_error != null || exam == null) {
      return Scaffold(
        appBar: AppBar(title: const Text('Exam could not be opened')),
        body: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(_error ?? 'The assigned exam is unavailable.'),
                const SizedBox(height: 12),
                FilledButton(
                  onPressed: () {
                    setState(() {
                      _loading = true;
                      _error = null;
                    });
                    _loadExam();
                  },
                  child: const Text('Try again'),
                ),
                TextButton(
                  onPressed: () => Navigator.pop(context),
                  child: const Text('Back to exams'),
                ),
              ],
            ),
          ),
        ),
      );
    }
    if (_submitted) return _buildSubmitted(context);
    if (exam.questions.isEmpty) {
      return Scaffold(
        body: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text('No questions are available'),
              TextButton(
                onPressed: () => Navigator.pop(context),
                child: const Text('Back to exams'),
              ),
            ],
          ),
        ),
      );
    }
    final question = exam.questions[_currentIndex];
    final subjects = _subjects(exam);
    final subjectIndices = [
      for (var index = 0; index < exam.questions.length; index++)
        if ((_subjectFor(exam.questions[index].subject) ??
                _subjectFor(exam.assignment.subject) ??
                'Other') ==
            _subject)
          index,
    ];
    final position = subjectIndices.indexOf(_currentIndex);
    final answered = _answers.length;
    final hasAnswer = _answers.containsKey(question.id);
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) unawaited(_reportIntegrityEvent('unexpected_exam_exit'));
      },
      child: Scaffold(
        appBar: AppBar(
          automaticallyImplyLeading: false,
          title: Text(exam.assignment.name, maxLines: 1),
          actions: [
            IconButton(
              tooltip: 'Question palette',
              onPressed: () => _showPalette(exam),
              icon: Badge(
                label: Text('$answered/${exam.questions.length}'),
                child: const Icon(Icons.grid_view_outlined),
              ),
            ),
            IconButton(
              tooltip: 'Exam settings',
              onPressed: _showSettings,
              icon: const Icon(Icons.settings_outlined),
            ),
            TextButton(onPressed: _confirmSubmit, child: const Text('Exit')),
          ],
        ),
        body: SafeArea(
          child: Column(
            children: [
              _ExamHeader(
                exam: exam,
                question: question,
                index: _currentIndex,
                secondsRemaining: _remainingSeconds,
                subject: _subject ?? 'Subject',
                onChooseSubject: () => _showSubjects(subjects, exam),
                onReportIssue: () => _reportIssue(question),
              ),
              Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 8,
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        '${_subject ?? 'Subject'} · ${position + 1} of ${subjectIndices.length}',
                        style: Theme.of(context).textTheme.labelLarge,
                      ),
                    ),
                    TextButton.icon(
                      onPressed: _toggleReview,
                      icon: Icon(
                        _reviewed.contains(question.id)
                            ? Icons.bookmark
                            : Icons.bookmark_outline,
                      ),
                      label: Text(
                        _reviewed.contains(question.id) ? 'Marked' : 'Mark',
                      ),
                    ),
                  ],
                ),
              ),
              Expanded(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Card(
                        child: Padding(
                          padding: const EdgeInsets.all(16),
                          child: MathContent(
                            text: question.text,
                            textScale: _largeText ? 1.15 : 1,
                            style: Theme.of(context).textTheme.titleMedium,
                          ),
                        ),
                      ),
                      if (question.imageUrl != null) ...[
                        const SizedBox(height: 12),
                        Image.network(
                          question.imageUrl!,
                          height: 240,
                          fit: BoxFit.contain,
                          errorBuilder: (_, _, _) =>
                              const Text('Question image could not be loaded.'),
                        ),
                      ],
                      const SizedBox(height: 10),
                      const Text('Choose one answer'),
                      RadioGroup<int>(
                        groupValue: _answers[question.id],
                        onChanged: _submitting
                            ? (_) {}
                            : (value) {
                                if (value != null) _changeAnswer(value);
                              },
                        child: Column(
                          children: [
                            for (
                              var index = 0;
                              index < question.options.length;
                              index++
                            )
                              Card(
                                color: _answers[question.id] == index
                                    ? Theme.of(context)
                                        .colorScheme
                                        .primaryContainer
                                    : null,
                                child: RadioListTile<int>(
                                  value: index,
                                  title: Row(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      CircleAvatar(
                                        radius: 14,
                                        child: Text(
                                          String.fromCharCode(65 + index),
                                        ),
                                      ),
                                      const SizedBox(width: 10),
                                      Expanded(
                                        child: MathContent(
                                          text: question.options[index],
                                          textScale: _largeText ? 1.15 : 1,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              _ExamFooter(
                saveState: _saveState,
                saveError: _saveError,
                monitorError: _monitorError,
                submitError: _submitError,
                answered: answered,
                total: exam.questions.length,
                hasAnswer: hasAnswer,
                submitting: _submitting,
                canPrevious: position > 0,
                canNext: position >= 0 && position < subjectIndices.length - 1,
                onPrevious: () => _visitQuestion(subjectIndices[position - 1]),
                onNext: () => _visitQuestion(subjectIndices[position + 1]),
                onClear: _clearAnswer,
                onPalette: () => _showPalette(exam),
                onSubmit: _confirmSubmit,
              ),
            ],
          ),
        ),
        bottomSheet: _violation == null
            ? null
            : _ViolationWarning(
                data: _violation!,
                onClose: () => setState(() => _violation = null),
              ),
      ),
    );
  }

  Widget _buildSubmitted(BuildContext context) {
    final result = _submittedExam;
    return Scaffold(
      body: Center(
        child: Padding(
          padding: const EdgeInsets.all(28),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.check_circle_outline, size: 52),
              const SizedBox(height: 14),
              Text(
                'Exam submitted',
                style: Theme.of(context).textTheme.headlineSmall,
              ),
              const SizedBox(height: 8),
              Text(
                result?.score != null && result?.totalMarks != null
                    ? 'Score: ${result!.score} / ${result.totalMarks}'
                    : 'Your submission is saved. Results will be shown when they are released.',
              ),
              if (_submitError != null) ...[
                const SizedBox(height: 10),
                ErrorCard(message: _submitError!),
                FilledButton(
                  onPressed: _finishSubmission,
                  child: const Text('Retry submit'),
                ),
              ],
              const SizedBox(height: 14),
              FilledButton(
                onPressed: () => Navigator.pop(context),
                child: const Text('Back to exams'),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _showPalette(StartedExam exam) async {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (context) => SafeArea(
        child: SizedBox(
          height: MediaQuery.sizeOf(context).height * 0.78,
          child: Column(
            children: [
              Padding(
                padding: const EdgeInsets.all(18),
                child: Text(
                  'Question palette · ${_answers.length} of ${exam.questions.length} answered',
                  style: Theme.of(context).textTheme.titleLarge,
                ),
              ),
              Expanded(
                child: GridView.builder(
                  padding: const EdgeInsets.all(12),
                  gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: 5,
                    mainAxisSpacing: 8,
                    crossAxisSpacing: 8,
                  ),
                  itemCount: exam.questions.length,
                  itemBuilder: (context, index) {
                    final question = exam.questions[index];
                    final status = _status(question);
                    return OutlinedButton(
                      style: OutlinedButton.styleFrom(
                        backgroundColor: _statusColor(context, status),
                        side: BorderSide(
                          color: index == _currentIndex
                              ? Theme.of(context).colorScheme.primary
                              : Colors.transparent,
                          width: 2,
                        ),
                      ),
                      onPressed: () {
                        _visitQuestion(index);
                        Navigator.pop(context);
                      },
                      child: Text('${index + 1}'),
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _showSubjects(List<String> subjects, StartedExam exam) async {
    final selected = await showModalBottomSheet<String>(
      context: context,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const ListTile(title: Text('Choose Subject')),
            for (final subject in subjects)
              ListTile(
                title: Text(subject),
                subtitle: Text(
                  '${exam.questions.where((q) => (_subjectFor(q.subject) ?? _subjectFor(exam.assignment.subject) ?? 'Other') == subject && _answers.containsKey(q.id)).length}/${exam.questions.where((q) => (_subjectFor(q.subject) ?? _subjectFor(exam.assignment.subject) ?? 'Other') == subject).length} answered',
                ),
                onTap: () => Navigator.pop(context, subject),
              ),
          ],
        ),
      ),
    );
    if (selected == null || !mounted) return;
    final firstIndex = exam.questions.indexWhere(
      (q) =>
          (_subjectFor(q.subject) ??
              _subjectFor(exam.assignment.subject) ??
              'Other') ==
          selected,
    );
    if (firstIndex >= 0) _visitQuestion(firstIndex);
  }

  Future<void> _showSettings() async {
    final value = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Exam Settings'),
        content: SegmentedButton<bool>(
          segments: const [
            ButtonSegment(value: false, label: Text('Standard')),
            ButtonSegment(value: true, label: Text('Large')),
          ],
          selected: {_largeText},
          onSelectionChanged: (selected) =>
              Navigator.pop(context, selected.first),
        ),
      ),
    );
    if (value != null && mounted) setState(() => _largeText = value);
  }

  Future<void> _reportIssue(ExamQuestion question) async {
    final exam = _exam;
    if (exam == null) return;
    await showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Report question issue'),
        content: Text(
          'Contact your CETNova exam administrator and mention question ${_currentIndex + 1} in ${exam.assignment.name}.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Close'),
          ),
        ],
      ),
    );
  }
}

class _ExamHeader extends StatelessWidget {
  const _ExamHeader({
    required this.exam,
    required this.question,
    required this.index,
    required this.secondsRemaining,
    required this.subject,
    required this.onChooseSubject,
    required this.onReportIssue,
  });

  final StartedExam exam;
  final ExamQuestion question;
  final int index;
  final int secondsRemaining;
  final String subject;
  final VoidCallback onChooseSubject;
  final VoidCallback onReportIssue;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final minutes = secondsRemaining ~/ 60;
    final seconds = secondsRemaining % 60;
    return Card(
      margin: const EdgeInsets.fromLTRB(12, 8, 12, 0),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: onChooseSubject,
                    icon: const Icon(Icons.expand_more),
                    label: Text(subject, overflow: TextOverflow.ellipsis),
                  ),
                ),
                const SizedBox(width: 8),
                Text(
                  '${minutes.toString().padLeft(2, '0')}:${seconds.toString().padLeft(2, '0')}',
                  style: theme.textTheme.titleMedium?.copyWith(
                    color: secondsRemaining <= 300
                        ? theme.colorScheme.error
                        : null,
                    fontFeatures: const [FontFeature.tabularFigures()],
                    fontWeight: FontWeight.w900,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              '$subject${question.chapter == null ? '' : ' · ${question.chapter}'}',
              style: theme.textTheme.titleSmall,
            ),
            Text(
              '${exam.assignment.name} · +${question.marks} Marks · ${question.negativeMarks > 0 ? '−${question.negativeMarks} Negative Marking' : 'No Negative Marking'} · Total ${exam.questions.length}',
              style: theme.textTheme.bodySmall,
            ),
            Text(
              'Attempt ${exam.attemptNumber} · Question ${index + 1} of ${exam.questions.length}',
              style: TextStyle(color: theme.colorScheme.tertiary),
            ),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton.icon(
                onPressed: onReportIssue,
                icon: const Icon(Icons.report_outlined),
                label: const Text('Report Error'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ExamFooter extends StatelessWidget {
  const _ExamFooter({
    required this.saveState,
    required this.saveError,
    required this.monitorError,
    required this.submitError,
    required this.answered,
    required this.total,
    required this.hasAnswer,
    required this.submitting,
    required this.canPrevious,
    required this.canNext,
    required this.onPrevious,
    required this.onNext,
    required this.onClear,
    required this.onPalette,
    required this.onSubmit,
  });

  final String saveState;
  final String? saveError;
  final String? monitorError;
  final String? submitError;
  final int answered;
  final int total;
  final bool hasAnswer;
  final bool submitting;
  final bool canPrevious;
  final bool canNext;
  final VoidCallback onPrevious;
  final VoidCallback onNext;
  final VoidCallback onClear;
  final VoidCallback onPalette;
  final VoidCallback onSubmit;

  @override
  Widget build(BuildContext context) => Material(
    elevation: 5,
    child: Padding(
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 10),
      child: SafeArea(
        top: false,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Align(
              alignment: Alignment.centerLeft,
              child: Text(switch (saveState) {
                'saving' => 'Saving answers…',
                'error' => saveError ?? 'Answers could not be saved',
                'saved' => 'Answers saved',
                _ => '$answered of $total answered',
              }),
            ),
            if (monitorError != null)
              Text(
                monitorError!,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            if (submitError != null)
              Text(
                submitError!,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed: canPrevious && !submitting ? onPrevious : null,
                    child: const Text('Prev'),
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: OutlinedButton(
                    onPressed: hasAnswer && !submitting ? onClear : null,
                    child: const Text('Clear'),
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: FilledButton(
                    onPressed: canNext && !submitting ? onNext : null,
                    child: const Text('Next'),
                  ),
                ),
              ],
            ),
            Row(
              children: [
                Expanded(
                  child: TextButton.icon(
                    onPressed: onPalette,
                    icon: const Icon(Icons.grid_view),
                    label: const Text('Question palette'),
                  ),
                ),
                Expanded(
                  child: FilledButton.tonal(
                    onPressed: submitting ? null : onSubmit,
                    child: Text(submitting ? 'Submitting…' : 'Submit'),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    ),
  );
}

class _ViolationWarning extends StatelessWidget {
  const _ViolationWarning({required this.data, required this.onClose});

  final Map<String, dynamic> data;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    final count = data['count'] as int? ?? 1;
    final maxViolations = data['maxViolations'] as int? ?? 3;
    final reason = data['reason'] as String? ?? '';
    final finalWarning = count >= 3;
    final title = finalWarning
        ? 'Final exam warning'
        : count == 2
        ? 'Second exam warning'
        : 'Exam warning';
    final message = switch (reason) {
      'app_background' => 'CETNova was moved to the background. Do not leave the examination again.',
      'system_ui_visible' =>
        'System navigation was opened during the examination.',
      'screenshot_detected' =>
        'A screenshot was detected during the examination.',
      'screen_recording_detected' =>
        'Screen recording was detected during the examination.',
      _ => 'A previous examination policy violation was recorded.',
    };
    return Material(
      color: const Color(0xFF7F1D1D),
      child: SafeArea(
        child: Center(
          child: Card(
            margin: const EdgeInsets.all(24),
            color: Colors.white,
            child: Padding(
              padding: const EdgeInsets.all(22),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Icon(
                    Icons.warning_amber,
                    size: 42,
                    color: Color(0xFFB91C1C),
                  ),
                  const SizedBox(height: 12),
                  Text(title, style: Theme.of(context).textTheme.headlineSmall),
                  const SizedBox(height: 8),
                  Text(message),
                  const SizedBox(height: 8),
                  Text('Violation $count of $maxViolations permitted'),
                  const SizedBox(height: 8),
                  Text(
                    data['autoSubmitted'] == true || count > maxViolations
                        ? 'Your exam has been submitted automatically under the exam security policy.'
                        : 'This incident has been recorded and reported to the examination administrator.',
                  ),
                  const SizedBox(height: 12),
                  SizedBox(
                    width: double.infinity,
                    child: FilledButton(
                      onPressed: onClose,
                      child: const Text('Return to examination'),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

Color _statusColor(BuildContext context, _QuestionStatus status) {
  final theme = Theme.of(context);
  return switch (status) {
    _QuestionStatus.answered => theme.colorScheme.tertiary,
    _QuestionStatus.marked => const Color(0xFFF59E0B),
    _QuestionStatus.notAnswered => const Color(0xFFFEE2E2),
    _QuestionStatus.answeredMarked => const Color(0xFF7C3AED),
    _QuestionStatus.notVisited => theme.colorScheme.surfaceContainerHighest,
  };
}

class MathContent extends StatelessWidget {
  const MathContent({
    required this.text,
    this.style,
    this.textScale = 1,
    super.key,
  });

  final String text;
  final TextStyle? style;
  final double textScale;

  @override
  Widget build(BuildContext context) {
    final spans = <InlineSpan>[];
    final delimiter = RegExp(
      r'\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\$([^$\n]+?)\$|\\\(([\s\S]+?)\\\)',
    );
    var offset = 0;
    for (final match in delimiter.allMatches(text)) {
      if (match.start > offset) {
        spans.add(TextSpan(text: text.substring(offset, match.start)));
      }
      final latex =
          match.group(1) ??
          match.group(2) ??
          match.group(3) ??
          match.group(4) ??
          '';
      try {
        spans.add(
          WidgetSpan(
            alignment: PlaceholderAlignment.middle,
            child: Math.tex(
              latex.trim(),
              textStyle: style?.copyWith(
                fontSize: (style?.fontSize ?? 16) * textScale,
              ),
            ),
          ),
        );
      } catch (_) {
        spans.add(TextSpan(text: match.group(0)));
      }
      offset = match.end;
    }
    if (offset < text.length || spans.isEmpty) {
      spans.add(TextSpan(text: text.substring(offset)));
    }
    return SelectableText.rich(
      TextSpan(
        style: style?.copyWith(fontSize: (style?.fontSize ?? 16) * textScale),
        children: spans,
      ),
    );
  }
}

extension<T> on List<T> {
  T? get firstOrNull => isEmpty ? null : first;
}
