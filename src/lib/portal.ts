export interface Member {
  id: string;
  email: string;
  name: string;
  role: "admin" | "tester";
  status: "pending" | "active" | "paused";
  tester_code: string;
  joined_at: string | null;
  apps: string[];
}
export interface App {
  id: string;
  name: string;
  package_name: string;
  platform: string;
  description: string;
  icon: string;
  optin_url: string;
  install_url: string;
  version: string;
  whats_new: string;
  status: string;
  target_days: number;
  target_testers: number;
  build_id: string;
  build_parts: number;
  build_size: number;
  created_at: string;
}
export type Kind = "manual" | "link" | "daily" | "event";
export interface Task {
  id: string;
  app_id: string;
  title: string;
  instructions: string;
  kind: Kind;
  link_target: string;
  custom_url: string;
  event_key: string;
  needs_proof: boolean;
  sort_order: number;
}
export interface Assignment {
  id: string;
  app_id: string;
  task_id: string;
  member_id: string;
  status: "todo" | "done" | "blocked";
  done_source: string | null;
  note: string;
  proof: string;
  updated_at: string;
}
export interface Checkin {
  app_id: string;
  member_id: string;
  day: string;
  source: string;
}
export interface Issue {
  id: string;
  app_id: string;
  member_id: string;
  task_id: string;
  title: string;
  details: string;
  severity: string;
  device: string;
  shot: string;
  status: string;
  admin_reply: string;
  created_at: string;
}
export interface PortalData {
  today: string;
  members: Member[];
  apps: App[];
  tasks: Task[];
  app_testers: { app_id: string; member_id: string; joined_on: string }[];
  assignments: Assignment[];
  checkins: Checkin[];
  issues: Issue[];
  keys: { app_id: string; api_key: string }[];
}

export const sources: Record<string, string> = {
  tester: "Marked by tester",
  auto: "Auto",
  app: "From the app",
  admin: "Set by admin",
};
export const platformNames: Record<string, string> = { android: "Android", ios: "iOS", web: "Web" };

export function addDay(date: string, offset: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}
export function daysDone(
  data: Pick<PortalData, "app_testers" | "checkins">,
  appId: string,
  memberId: string,
) {
  const joined = data.app_testers.find(
    (x) => x.app_id === appId && x.member_id === memberId,
  )?.joined_on;
  return data.checkins.filter(
    (c) => c.app_id === appId && c.member_id === memberId && (!joined || c.day >= joined),
  ).length;
}
export function displayName(m: { name: string; email: string } | undefined) {
  return m ? m.name.trim() || m.email.split("@")[0] || m.email : "Tester";
}
export function titleCase(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
const dayFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
export function formatDay(day: string) {
  return dayFormat.format(new Date(`${day}T00:00:00Z`));
}
const timeFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Dhaka",
});
export function formatTime(value: string) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : timeFormat.format(d);
}
/** Links come from saved data, so only ever open web addresses. */
export function safeUrl(url: string) {
  return /^https?:\/\//i.test(url) ? url : "";
}
export function siteUrl() {
  return `${window.location.origin}/`;
}

export function flutterSnippet(key: string) {
  return `// Add http and shared_preferences to pubspec.yaml.
import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

class AppTester {
  static final _url = Uri.parse('${siteUrl()}api/ping');
  static const _key = '${key}';

  // Ask the tester for their code once, then save it.
  static Future<void> saveTesterCode(String code) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('apptester_code', code.trim().toUpperCase());
  }

  static Future<void> sendEvent(String event) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final code = prefs.getString('apptester_code');
      if (code == null || code.isEmpty) return;
      // The free server sleeps when idle, so give it time to wake up.
      await http
          .post(_url,
              headers: {'Content-Type': 'application/json'},
              body: jsonEncode({'key': _key, 'code': code, 'event': event}))
          .timeout(const Duration(seconds: 90));
    } catch (_) {
      // Testing must never interrupt the app.
    }
  }
}

// In main(), at each launch (no await, so the app never waits):
//   WidgetsFlutterBinding.ensureInitialized();
//   AppTester.sendEvent('open');
// After the tester uses a feature:
//   AppTester.sendEvent('scan_done');`;
}
