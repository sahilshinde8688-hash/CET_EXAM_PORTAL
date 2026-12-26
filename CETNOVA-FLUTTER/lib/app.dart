import 'dart:async';

import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import 'auth/auth_controller.dart';
import 'auth/auth_screens.dart';
import 'data/api_client.dart';
import 'data/api_scope.dart';
import 'exam/exam_screen.dart';
import 'theme/theme_controller.dart';

class HomeTab extends StatelessWidget {
  const HomeTab({required this.onSelectTab, super.key});

  final ValueChanged<int> onSelectTab;

  @override
  Widget build(BuildContext context) {
    final user = AuthScope.of(context).user;
    return SafeArea(
      child: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          Row(
            children: [
              Expanded(
                child: Text.rich(
                  TextSpan(
                    style: const TextStyle(
                      fontSize: 21,
                      fontWeight: FontWeight.w900,
                      color: Color(0xFF172235),
                    ),
                    children: [
                      const TextSpan(text: 'CET'),
                      TextSpan(
                        text: 'NOVA',
                        style: TextStyle(
                          color: Theme.of(context).colorScheme.primary,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              IconButton(
                tooltip: 'Toggle light and dark theme',
                onPressed: () {
                  final theme = ThemeScope.of(context);
                  theme.setPreference(
                    theme.preference == ThemePreference.dark
                        ? ThemePreference.light
                        : ThemePreference.dark,
                  );
                },
                icon: const Icon(Icons.brightness_6_outlined),
              ),
            ],
          ),
          const Text('LEARN. PREPARE. EXCEL.'),
          const SizedBox(height: 32),
          Text(
            'Welcome back, ${user?.name.split(' ').first ?? 'student'}.',
            style: Theme.of(context).textTheme.headlineMedium,
          ),
          const SizedBox(height: 8),
          const Text(
            'Your CETNova study space, designed for learning on the go.',
          ),
          const SizedBox(height: 22),
          Card(
            color: Theme.of(context).colorScheme.primary,
            child: Padding(
              padding: const EdgeInsets.all(22),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(
                    Icons.school_outlined,
                    color: Theme.of(context).colorScheme.onPrimary,
                  ),
                  const SizedBox(height: 14),
                  Text(
                    'YOUR STUDENT SPACE',
                    style: TextStyle(
                      color: Theme.of(context).colorScheme.onPrimary,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    'Everything in one place.',
                    style: Theme.of(context).textTheme.titleLarge?.copyWith(
                      color: Theme.of(context).colorScheme.onPrimary,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    'Find exams assigned by your admin, take them on your phone, and keep your answers synced.',
                    style: TextStyle(
                      color: Theme.of(context).colorScheme.onPrimary
                          .withValues(alpha: 0.9),
                    ),
                  ),
                  const SizedBox(height: 12),
                  OutlinedButton.icon(
                    onPressed: () => onSelectTab(1),
                    icon: const Icon(Icons.arrow_forward),
                    label: const Text('Explore examinations'),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 26),
          Text('Quick access', style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 8),
          _QuickLink(
            icon: Icons.assignment_outlined,
            title: 'Examinations',
            detail: 'View assigned tests',
            onTap: () => onSelectTab(1),
          ),
          _QuickLink(
            icon: Icons.insert_chart_outlined,
            title: 'Results',
            detail: 'Review your progress',
            onTap: () => onSelectTab(2),
          ),
          _QuickLink(
            icon: Icons.account_circle_outlined,
            title: 'Profile',
            detail: 'Account and appearance',
            onTap: () => onSelectTab(3),
          ),
          const SizedBox(height: 20),
          const Text(
            'Assigned exams refresh automatically while you are using the app.',
            textAlign: TextAlign.center,
          ),
        ],
      ),
    );
  }
}

class _QuickLink extends StatelessWidget {
  const _QuickLink({
    required this.icon,
    required this.title,
    required this.detail,
    this.onTap,
  });

  final IconData icon;
  final String title;
  final String detail;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => Card(
    child: ListTile(
      leading: Icon(icon, color: Theme.of(context).colorScheme.primary),
      title: Text(title),
      subtitle: Text(detail),
      trailing: const Icon(Icons.chevron_right),
      onTap: onTap,
    ),
  );
}

class ExaminationsTab extends StatefulWidget {
  const ExaminationsTab({super.key});

  @override
  State<ExaminationsTab> createState() => _ExaminationsTabState();
}

class _ExaminationsTabState extends State<ExaminationsTab>
    with WidgetsBindingObserver {
  List<AssignedExam> _assignments = const [];
  bool _loading = true;
  bool _requestInFlight = false;
  String? _error;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load(showSpinner: true);
    _timer = Timer.periodic(const Duration(seconds: 15), (_) => _load());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _load();
  }

  Future<void> _load({bool showSpinner = false}) async {
    if (_requestInFlight) return;
    _requestInFlight = true;
    if (showSpinner && mounted) setState(() => _loading = true);
    try {
      final next = await AuthScope.of(
        context,
      ).withAccessToken((token) => ApiScope.of(context).assignedExams(token));
      if (mounted) {
        setState(() {
          _assignments = next;
          _error = null;
        });
      }
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      _requestInFlight = false;
      if (mounted) {
        setState(() {
          _loading = false;
        });
      }
    }
  }

  Future<void> _openExam(AssignedExam exam) async {
    final resume = exam.status == 'In Progress';
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(resume ? 'Resume exam?' : 'Start exam?'),
        content: Text(
          resume
              ? 'Continue ${exam.name}? Your saved answers will be restored.'
              : 'Starting ${exam.name} will begin your timed attempt.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Not now'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(resume ? 'Resume' : 'Start'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    await Navigator.of(context).push(
      MaterialPageRoute<void>(builder: (_) => ExamScreen(assignment: exam)),
    );
    _load(showSpinner: true);
  }

  @override
  Widget build(BuildContext context) => SafeArea(
    child: RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(18),
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'YOUR STUDY PLAN',
                      style: TextStyle(
                        color: Theme.of(context).colorScheme.primary,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    Text(
                      'Examinations',
                      style: Theme.of(context).textTheme.headlineMedium,
                    ),
                    const Text(
                      'Exams assigned to your account appear here automatically.',
                    ),
                  ],
                ),
              ),
              IconButton(
                tooltip: 'Refresh assigned exams',
                onPressed: () => _load(showSpinner: true),
                icon: const Icon(Icons.refresh),
              ),
            ],
          ),
          const SizedBox(height: 14),
          const Text('●  Checking for new assignments every 15 seconds'),
          if (_error != null) ...[
            const SizedBox(height: 12),
            ErrorCard(message: _error!),
            TextButton(
              onPressed: () => _load(showSpinner: true),
              child: const Text('Retry'),
            ),
          ],
          if (_loading)
            const Padding(
              padding: EdgeInsets.all(36),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_assignments.isEmpty && _error == null)
            const NoticeCard(
              message: 'No exams assigned yet. When your admin assigns an exam to your account, it will appear here.',
            )
          else
            ..._assignments.map(
              (exam) => _ExamAssignmentCard(
                exam: exam,
                onOpen: () => _openExam(exam),
              ),
            ),
          const NoticeCard(
            message: 'Exam timing, questions, attempts and scoring are controlled by CETNova.',
          ),
        ],
      ),
    ),
  );
}

class _ExamAssignmentCard extends StatelessWidget {
  const _ExamAssignmentCard({required this.exam, required this.onOpen});

  final AssignedExam exam;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) {
    final upcoming = exam.status == 'Upcoming';
    final resumable = exam.status == 'In Progress' && exam.allowResume;
    final canStart = exam.status == 'Available' || resumable;
    final action = resumable
        ? 'Resume exam'
        : exam.status == 'Available'
        ? 'Start exam'
        : upcoming
        ? 'Starts ${_formatDate(exam.startDateTime)}'
        : exam.status == 'In Progress'
        ? 'Resume unavailable'
        : exam.status == 'Submitted'
        ? 'Attempts completed'
        : 'Exam unavailable';
    return Card(
      margin: const EdgeInsets.only(top: 14),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(
                  Icons.assignment_outlined,
                  color: Theme.of(context).colorScheme.primary,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        exam.name,
                        style: Theme.of(context).textTheme.titleMedium,
                      ),
                      Text(exam.subject ?? exam.examType ?? 'CET examination'),
                    ],
                  ),
                ),
                Chip(label: Text(exam.status)),
              ],
            ),
            const SizedBox(height: 16),
            Wrap(
              spacing: 16,
              runSpacing: 8,
              children: [
                Text('${exam.duration} min'),
                Text('${exam.questionCount} questions'),
                Text('${exam.totalMarks} marks'),
              ],
            ),
            const SizedBox(height: 10),
            Text('Closes ${_formatDate(exam.endDateTime)}'),
            Text(
              exam.attemptsRemaining == null
                  ? 'Unlimited attempts'
                  : '${exam.attemptsRemaining} attempt${exam.attemptsRemaining == 1 ? '' : 's'} remaining',
            ),
            const SizedBox(height: 10),
            SizedBox(
              width: double.infinity,
              child: FilledButton(
                onPressed: canStart ? onOpen : null,
                child: Text(action),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class ResultsTab extends StatelessWidget {
  const ResultsTab({super.key});

  @override
  Widget build(BuildContext context) => SafeArea(
    child: ListView(
      padding: const EdgeInsets.all(20),
      children: [
        Text(
          'YOUR PERFORMANCE',
          style: TextStyle(color: Theme.of(context).colorScheme.primary),
        ),
        Text('Results', style: Theme.of(context).textTheme.headlineMedium),
        const SizedBox(height: 10),
        const Text(
          'Results will be shown when CETNova makes them available to your account.',
        ),
        const SizedBox(height: 22),
        const NoticeCard(
          message: 'No results to show yet. Your authorized examination results and review details will appear here after sign-in.',
        ),
      ],
    ),
  );
}

class ProfileTab extends StatelessWidget {
  const ProfileTab({super.key});

  @override
  Widget build(BuildContext context) {
    final user = AuthScope.of(context).user;
    final theme = ThemeScope.of(context);
    return SafeArea(
      child: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          Text(
            'ACCOUNT',
            style: TextStyle(color: Theme.of(context).colorScheme.primary),
          ),
          Text(
            'Profile & settings',
            style: Theme.of(context).textTheme.headlineMedium,
          ),
          const SizedBox(height: 16),
          Card(
            child: ListTile(
              leading: const CircleAvatar(child: Icon(Icons.person_outline)),
              title: Text(user?.name ?? 'Your CETNova account'),
              subtitle: Text(
                [
                  user?.email ?? '',
                  if (user?.branch != null) '${user!.branch} learning center',
                  if (user?.mhcetId != null) 'Student ID: ${user!.mhcetId}',
                ].where((item) => item.isNotEmpty).join('\n'),
              ),
            ),
          ),
          const SizedBox(height: 20),
          FilledButton.tonal(
            onPressed: () async {
              try {
                await AuthScope.of(context).logout();
              } catch (error) {
                if (context.mounted) {
                  ScaffoldMessenger.of(context)
                      .showSnackBar(SnackBar(content: Text(error.toString())));
                }
              }
            },
            child: const Text('Sign out'),
          ),
          const SizedBox(height: 22),
          Text('Appearance', style: Theme.of(context).textTheme.titleLarge),
          const Text('Choose how CETNova looks on this device.'),
          const SizedBox(height: 10),
          SegmentedButton<ThemePreference>(
            segments: const [
              ButtonSegment(
                value: ThemePreference.light,
                label: Text('Light'),
                icon: Icon(Icons.light_mode_outlined),
              ),
              ButtonSegment(
                value: ThemePreference.dark,
                label: Text('Dark'),
                icon: Icon(Icons.dark_mode_outlined),
              ),
              ButtonSegment(
                value: ThemePreference.system,
                label: Text('System'),
                icon: Icon(Icons.settings_suggest_outlined),
              ),
            ],
            selected: {theme.preference},
            onSelectionChanged: (selected) =>
                theme.setPreference(selected.first),
          ),
          const SizedBox(height: 20),
          const NoticeCard(
            message: 'Authentication uses your existing CETNova account. Exam and result data are controlled by the existing CETNova API.',
          ),
        ],
      ),
    );
  }
}

String _formatDate(String value) {
  final date = DateTime.tryParse(value);
  if (date == null) return 'Schedule unavailable';
  return DateFormat('d MMM, h:mm a').format(date.toLocal());
}
