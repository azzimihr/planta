#!/usr/bin/env python3
"""Synchronize the calendar snapshot and materialize the next 23 hours of alarms."""

import argparse
import calendar as month_calendar
import copy
import datetime as dt
import getpass
import hashlib
import json
import math
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


FIREBASE_PATH = "calendar"
WINDOW_HOURS = 23
STATE_VERSION = 1
DEFAULT_VIEW = {
    "startHour": 4,
    "endHour": 22,
    "visibleDays": [1, 2, 3, 4, 5, 6, 7],
}

ROOT = Path(os.environ.get("HOME", ".")) / ".aio-calendar"
CURRENT_FILE = ROOT / "current.json"
MANIFEST_FILE = ROOT / "managed-alarms.json"
AUTH_FILE = ROOT / "auth.json"
LOCK_DIR = ROOT / ".lock"
LOG_FILE = ROOT / "termux.log"
SCRIPT_DIR = Path(__file__).resolve().parent
CONFIG_FILE = SCRIPT_DIR / "firebase-config.json"


def load_firebase_config():
    try:
        config = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise RuntimeError(f"missing config file: {CONFIG_FILE}")
    except (OSError, ValueError) as error:
        raise RuntimeError(f"bad config file: {error}")
    api_key = config.get("apiKey")
    database_url = config.get("databaseURL")
    if not api_key or not database_url:
        raise RuntimeError("Firebase config is incomplete")
    if "REPLACE_WITH_" in str(api_key) or "REPLACE_WITH_" in str(database_url):
        raise RuntimeError("Firebase config is not set")
    return api_key, database_url.rstrip("/")


def log(message):
    ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
    line = f"{dt.datetime.now().astimezone().isoformat(timespec='seconds')} {message}\n"
    with LOG_FILE.open("a", encoding="utf-8") as handle:
        handle.write(line)
    print(line, end="")


def atomic_write(path, value):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    temporary.write_text(json.dumps(value, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    os.chmod(temporary, 0o600)
    temporary.replace(path)


def load_json(path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default
    except (OSError, ValueError) as error:
        log(f"cannot load {path.name}: {error}")
        return default


def canonical_hash(value):
    encoded = json.dumps(value, separators=(",", ":"), sort_keys=True).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def validate_calendar(value):
    version = value.get("version") if isinstance(value, dict) else None
    if (not isinstance(value, dict) or isinstance(version, bool)
            or version != STATE_VERSION):
        raise ValueError("unsupported calendar version")
    source = copy.deepcopy(value)
    normalized = {
        "version": STATE_VERSION,
        "distances": {},
        "templates": {},
        "weekly": [],
        "dated": [],
        "overrides": {},
        "lengthOverrides": {},
        "accents": {},
        "privileged": [],
        "view": copy.deepcopy(DEFAULT_VIEW),
    }
    normalized.update(source)

    def dict_field(name):
        field = source.get(name)
        return field if isinstance(field, dict) else {}

    def list_field(name):
        field = source.get(name)
        return field if isinstance(field, list) else []

    normalized["distances"] = dict_field("distances")
    templates = source.get("templates")
    if isinstance(templates, dict):
        normalized["templates"] = templates
    elif isinstance(templates, list):
        converted = {}
        for template in templates:
            if isinstance(template, dict) and isinstance(template.get("name"), str):
                converted[template["name"]] = template
        normalized["templates"] = converted
    else:
        normalized["templates"] = {}
    normalized["weekly"] = [
        event for event in list_field("weekly") if isinstance(event, dict)
    ]
    normalized["dated"] = [
        event for event in list_field("dated") if isinstance(event, dict)
    ]
    normalized["overrides"] = dict_field("overrides")
    normalized["lengthOverrides"] = dict_field("lengthOverrides")
    normalized["accents"] = dict_field("accents")
    privileged = source.get("privileged")
    normalized["privileged"] = [
        name for name in privileged if isinstance(name, str)
    ] if isinstance(privileged, list) else []
    view = source.get("view")
    if isinstance(view, dict):
        merged_view = copy.deepcopy(DEFAULT_VIEW)
        merged_view.update(view)
        normalized["view"] = merged_view
    else:
        normalized["view"] = copy.deepcopy(DEFAULT_VIEW)

    for template in normalized["templates"].values():
        if not isinstance(template, dict):
            continue
        if not isinstance(template.get("items"), list):
            template["items"] = []
        if "color" not in template:
            template["color"] = None
        if "duration" not in template:
            template["duration"] = None
        template["dnb"] = template.get("dnb") is True

    for event in normalized["weekly"] + normalized["dated"]:
        if event.get("template"):
            event.pop("color", None)
        days = event.get("days")
        if isinstance(days, list) or days:
            alarms = event.get("alarms")
            if isinstance(alarms, list):
                event["alarms"] = {
                    str(index): enabled is True
                    for index, enabled in enumerate(alarms)
                    if enabled is True
                }
            elif not isinstance(alarms, dict):
                event["alarms"] = {}
        else:
            event["alarm"] = event.get("alarm") is True
    normalized["version"] = STATE_VERSION
    return normalized


def request_json(url, method="GET", body=None, headers=None):
    data = None if body is None else json.dumps(body).encode("utf-8")
    request = urllib.request.Request(url, data=data, method=method, headers=headers or {})
    with urllib.request.urlopen(request, timeout=15) as response:
        return json.loads(response.read().decode("utf-8"))


def firebase_url(path, token):
    _, database_url = load_firebase_config()
    query = urllib.parse.urlencode({"auth": token})
    return f"{database_url}/{path.strip('/')}.json?{query}"


def refresh_id_token(refresh_token):
    api_key, _ = load_firebase_config()
    query = urllib.parse.urlencode({"key": api_key})
    body = urllib.parse.urlencode({
        "grant_type": "refresh_token",
        "refresh_token": refresh_token,
    }).encode("utf-8")
    request = urllib.request.Request(
        f"https://securetoken.googleapis.com/v1/token?{query}",
        data=body,
        method="POST",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    with urllib.request.urlopen(request, timeout=15) as response:
        result = json.loads(response.read().decode("utf-8"))
    return result["id_token"], result.get("refresh_token", refresh_token)


def setup_auth():
    api_key, _ = load_firebase_config()
    email = input("Firebase email: ").strip()
    password = getpass.getpass("Firebase password: ")
    query = urllib.parse.urlencode({"key": api_key})
    body = json.dumps({
        "email": email,
        "password": password,
        "returnSecureToken": True,
    }).encode("utf-8")
    result = request_json(
        f"https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?{query}",
        method="POST",
        body=json.loads(body),
        headers={"Content-Type": "application/json"},
    )
    atomic_write(AUTH_FILE, {
        "refreshToken": result["refreshToken"],
        "localId": result.get("localId"),
    })
    log("Firebase refresh token saved")


def fetch_calendar():
    auth = load_json(AUTH_FILE, {})
    if not isinstance(auth, dict):
        auth = {}
    refresh_token = auth.get("refreshToken")
    if not refresh_token:
        raise RuntimeError(f"run --setup-auth first; missing {AUTH_FILE}")
    token, rotated = refresh_id_token(refresh_token)
    if rotated != refresh_token:
        auth["refreshToken"] = rotated
        atomic_write(AUTH_FILE, auth)
    return request_json(firebase_url(FIREBASE_PATH, token))


def save_firebase_snapshot(incoming):
    incoming = validate_calendar(incoming)
    previous = load_json(CURRENT_FILE, None)
    if previous is not None and canonical_hash(previous) == canonical_hash(incoming):
        return False

    timestamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    snapshot = ROOT / f"ca-{timestamp}.json"
    suffix = 1
    while snapshot.exists():
        snapshot = ROOT / f"ca-{timestamp}-{suffix}.json"
        suffix += 1
    atomic_write(snapshot, incoming)
    atomic_write(CURRENT_FILE, incoming)
    log(f"saved Firebase snapshot {snapshot.name}")
    return True


def is_number(value):
    return (isinstance(value, (int, float)) and not isinstance(value, bool)
            and math.isfinite(value))


def parse_time(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("invalid event start")
    if not math.isfinite(value) or int(value) != value:
        raise ValueError("invalid event start")
    minutes = int(value)
    if minutes < 0 or minutes >= 24 * 60:
        raise ValueError("invalid event start")
    return minutes


def is_leap_year(year):
    return year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)


def event_occurs_on_date(event, date):
    """Mirror calendar-core.js eventOccursOnDate()."""
    iso = date.isoformat()
    stop_date = event.get("stopDate")
    if isinstance(stop_date, str) and stop_date and iso >= stop_date:
        return False
    year, month, day = date.year, date.month, date.day

    if event.get("monthly"):
        month_day = event.get("monthDay")
        if (isinstance(month_day, bool) or not isinstance(month_day, int)
                or month_day < 1 or month_day > 31):
            return False
        last_day = month_calendar.monthrange(year, month)[1]
        return day == min(month_day, last_day)

    days = event.get("days")
    if isinstance(days, list) or days:
        return isinstance(days, list) and date.isoweekday() in days

    if not event.get("yearly"):
        return event.get("date") == iso

    annual = event.get("date")
    if not isinstance(annual, str):
        return False
    match = re.match(r"^\d{4}-(\d{2})-(\d{2})$", annual)
    if not match:
        return False
    annual_month = int(match.group(1))
    annual_day = int(match.group(2))
    if month != annual_month:
        return False
    if annual_month == 2 and annual_day == 29 and not is_leap_year(year):
        return day == 28
    return day == annual_day


def resolve_occurrence(event, kind, templates, day_length_overrides):
    """Apply template defaults and per-date length/time overrides."""
    resolved = dict(event)
    resolved["kind"] = kind
    template_name = event.get("template")
    template = templates.get(template_name) if isinstance(template_name, str) else None
    if isinstance(template, dict):
        resolved["location"] = template.get("location")
        start = event.get("start")
        duration = event.get("duration")
        if duration is None:
            duration = template.get("duration")
        if is_number(start) and is_number(duration):
            resolved["end"] = start + duration
        else:
            resolved["end"] = None

    override = None
    if isinstance(day_length_overrides, dict):
        try:
            override = day_length_overrides.get(event.get("id"))
        except TypeError:
            override = None
    if is_number(override):
        start = resolved.get("start")
        if is_number(start):
            resolved["end"] = start + override
    elif isinstance(override, dict):
        if is_number(override.get("start")) and is_number(override.get("end")):
            resolved["start"] = override["start"]
            resolved["end"] = override["end"]
    return resolved


def collect_occurrences(calendar, date):
    """Resolve every event that happens on date, mirroring render collectEvents."""
    weekly = calendar.get("weekly")
    dated = calendar.get("dated")
    templates = calendar.get("templates")
    overrides = calendar.get("overrides")
    length_overrides = calendar.get("lengthOverrides")
    weekly = weekly if isinstance(weekly, list) else []
    dated = dated if isinstance(dated, list) else []
    templates = templates if isinstance(templates, dict) else {}
    overrides = overrides if isinstance(overrides, dict) else {}
    length_overrides = length_overrides if isinstance(length_overrides, dict) else {}

    iso = date.isoformat()
    disabled = overrides.get(iso)
    if not isinstance(disabled, list):
        disabled = []
    day_length_overrides = length_overrides.get(iso)
    if not isinstance(day_length_overrides, dict):
        day_length_overrides = {}

    out = []
    for event in weekly:
        if not isinstance(event, dict):
            continue
        if not event_occurs_on_date(event, date) or event.get("id") in disabled:
            continue
        out.append(resolve_occurrence(event, "weekly", templates, day_length_overrides))

    for event in dated:
        if not isinstance(event, dict):
            continue
        if not event_occurs_on_date(event, date):
            continue
        recurring = bool(event.get("yearly") or event.get("monthly"))
        if recurring and event.get("id") in disabled:
            continue
        kind = "monthly" if event.get("monthly") else "yearly" if event.get("yearly") else "dated"
        out.append(resolve_occurrence(event, kind, templates, day_length_overrides))

    def sort_key(event):
        start = safe_event_start(event)
        kind = event.get("kind")
        recurring = kind in ("weekly", "monthly", "yearly")
        end = event.get("end")
        duration = end - start if is_number(end) else 0
        return start, 0 if recurring else 1, -duration

    out.sort(key=sort_key)
    return out


def event_occurrences(calendar, now):
    end_of_window = now + dt.timedelta(hours=WINDOW_HOURS)
    occurrences = {}
    distances = calendar.get("distances")
    distances = distances if isinstance(distances, dict) else {}

    for day_offset in range(3):
        date = (now + dt.timedelta(days=day_offset)).date()
        iso = date.isoformat()
        events = collect_occurrences(calendar, date)
        previous_location = "dorm"
        for event in events:
            location = event.get("location")
            travel = distance_minutes(distances, previous_location, location)
            # `go` names where we head immediately after the event, so it is
            # the starting point for travel to whatever comes next.
            next_location = event.get("go") or location
            if next_location:
                previous_location = next_location

            if event.get("kind") == "weekly":
                alarms = event.get("alarms")
                alarm_on = isinstance(alarms, dict) and alarms.get(str(date.isoweekday())) is True
            else:
                alarm_on = event.get("alarm") is True
            if not alarm_on:
                continue
            add_occurrence(
                occurrences,
                event,
                iso,
                date,
                now,
                end_of_window,
                travel,
            )
    return occurrences


def distance_minutes(distances, location_a, location_b):
    if not location_a or not location_b or location_a == location_b:
        return 0
    key = "|".join(sorted((str(location_a), str(location_b))))
    value = distances.get(key, 0)
    return value if is_number(value) else 0


def safe_event_start(event):
    try:
        return parse_time(event.get("start"))
    except (KeyError, TypeError, ValueError):
        return 24 * 60


def add_occurrence(target, event, iso, date, now, end_of_window, travel):
    try:
        minutes = parse_time(event["start"])
        travel_minutes = travel if is_number(travel) else 0
        alarm_minutes = min(minutes - 20, minutes - travel_minutes - 10)
        alarm_date = date
        if alarm_minutes < 0:
            alarm_minutes += 24 * 60
            alarm_date -= dt.timedelta(days=1)
        alarm_when = dt.datetime.combine(
            alarm_date,
            dt.time(alarm_minutes // 60, alarm_minutes % 60),
            tzinfo=now.tzinfo,
        )
    except (KeyError, TypeError, ValueError):
        return
    if not now < alarm_when <= end_of_window:
        return
    event_id = str(event["id"])
    name = str(event["name"])
    key = f"{event_id}:{iso}"
    target[key] = {
        "eventId": event_id,
        "date": iso,
        "time": alarm_when.strftime("%H:%M"),
        "label": f"c:{name}",
    }


def run_am(action, alarm):
    hour, minute = map(int, alarm["time"].split(":"))
    if action == "set":
        command = [
            "am", "start", "-a", "android.intent.action.SET_ALARM",
            "--ei", "android.intent.extra.alarm.HOUR", str(hour),
            "--ei", "android.intent.extra.alarm.MINUTES", str(minute),
            "--es", "android.intent.extra.alarm.MESSAGE", alarm["label"],
            "--ez", "android.intent.extra.alarm.SKIP_UI", "true",
        ]
    else:
        command = [
            "am", "start", "-a", "android.intent.action.DISMISS_ALARM",
            "--es", "android.intent.extra.alarm.SEARCH_MODE", "android.label",
            "--es", "android.intent.extra.alarm.MESSAGE", alarm["label"],
            "--ez", "android.intent.extra.alarm.SKIP_UI", "true",
        ]
    result = subprocess.run(command, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip() or f"am exited {result.returncode}")


def reconcile(calendar):
    desired = event_occurrences(calendar, dt.datetime.now().astimezone())
    managed = load_json(MANIFEST_FILE, {})
    if not isinstance(managed, dict):
        managed = {}

    for key, old in list(managed.items()):
        if key not in desired or desired[key] != old:
            run_am("dismiss", old)
            subprocess.run(
                [
                    "am", "start",
                    "-a", "android.intent.action.MAIN",
                    "-c", "android.intent.category.HOME",
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            log(f"requested dismiss for {old['label']} ({key}); Google Clock may require UI confirmation")
            del managed[key]

    for key, alarm in desired.items():
        if managed.get(key) == alarm:
            continue
        run_am("set", alarm)
        log(f"enabled {alarm['label']} at {alarm['date']} {alarm['time']}")
        managed[key] = alarm
    atomic_write(MANIFEST_FILE, managed)


def acquire_lock():
    ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
    try:
        LOCK_DIR.mkdir(mode=0o700)
    except FileExistsError:
        raise RuntimeError("another calendar job is already running")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--setup-auth", action="store_true")
    args = parser.parse_args()
    wake_lock = None
    acquire_lock()
    try:
        if not args.setup_auth:
            wake_lock = subprocess.run(
                ["termux-wake-lock"],
                capture_output=True,
                text=True,
                check=False,
            )
            log("scheduler wake lock requested")
            log("calendar job started")

        if args.setup_auth:
            setup_auth()
            return

        calendar = load_json(CURRENT_FILE, None)
        try:
            incoming = fetch_calendar()
            if incoming is not None:
                save_firebase_snapshot(incoming)
                calendar = validate_calendar(incoming)
        except (OSError, ValueError, urllib.error.URLError, RuntimeError) as error:
            log(f"Firebase unavailable; using local snapshot: {error}")

        if calendar is None:
            log("no valid local calendar snapshot; nothing to reconcile")
            return
        reconcile(validate_calendar(calendar))
        log("calendar job completed")
    finally:
        if wake_lock is not None:
            subprocess.run(
                ["termux-wake-unlock"],
                capture_output=True,
                text=True,
                check=False,
            )
        try:
            LOCK_DIR.rmdir()
        except OSError:
            pass


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        log(f"fatal: {error}")
        sys.exit(1)
