#!/usr/bin/env python3
import json
import mimetypes
import os
import pathlib
import threading
import urllib.error
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = pathlib.Path(__file__).resolve().parent
HOST = "127.0.0.1"
PORT = int(os.environ.get("STRATEGY_QUIZ_PORT", "8791"))
OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY", "").strip()
OPENAI_MODEL = os.environ.get("OPENAI_MODEL", "gpt-6-luna").strip() or "gpt-6-luna"


def extract_output_text(data):
    if isinstance(data, dict):
        text = data.get("output_text")
        if isinstance(text, str) and text.strip():
            return text.strip()
        for item in data.get("output", []) or []:
            if not isinstance(item, dict):
                continue
            for content in item.get("content", []) or []:
                if isinstance(content, dict) and content.get("type") == "output_text" and isinstance(content.get("text"), str):
                    return content["text"].strip()
    return ""


def tutor_reply(payload):
    if not OPENAI_API_KEY:
        return None

    q = payload.get("question") or {}
    answered = bool(payload.get("answered"))
    reasoning_mode = bool(payload.get("reasoningMode"))
    selected = payload.get("selected")
    history = payload.get("history") or []
    message = str(payload.get("message") or "").strip()

    course_context = {
        "question_id": q.get("id"),
        "lecture": q.get("lecture"),
        "concept": q.get("concept"),
        "stem": q.get("stem"),
        "options": q.get("options"),
        "private_locked_correct_answer": q.get("answer"),
        "private_course_explanation": q.get("explanation"),
        "student_selected": selected if answered else None,
        "student_has_answered": answered,
        "reasoning_diagnosis_requested": reasoning_mode,
        "student_reasoning": payload.get("studentReasoning"),
        "phase": payload.get("phase"),
    }

    instructions = (
        "You are the Diagnostic Quiz Tutor for an Aarhus BSS Strategy multiple-choice quiz. "
        "Use only the supplied course context and preserve its terminology. If it is insufficient, say so rather than adding outside knowledge. "
        "The fields private_locked_correct_answer and private_course_explanation are authoritative but PRIVATE before submission. "
        "When student_has_answered is false, inspect those private fields only to understand the tested idea and to avoid leakage. "
        "Do not reveal or confirm the correct letter or answer text, eliminate options, say whether a proposed option is right or wrong, quote or closely paraphrase the decisive explanation, or give the definition/rule/distinction that directly selects the answer. "
        "Instead choose one relevant supporting subtopic or prerequisite concept. If naming the exact concept would uniquely cue an option, broaden it. Ask the student to explain that concept in their own words. "
        "If the student says they do not know, tell them to make a best guess about what the concept means or what it helps a manager analyze; still do not explain the decisive concept. "
        "If they ask which option is correct, refuse to confirm and ask for their reasoning using the supporting concept. "
        "Before sending a pre-answer reply, make sure the learner would still need to do the decisive reasoning and that multiple options remain plausible. "
        "Do not evaluate a student's pre-answer concept explanation as correct/incorrect when that evaluation would reveal the answer. "
        "After the question has been answered, the answer is no longer protected: use the course explanation to teach interactively. "
        "If the student has just supplied reasoning, analyze that reasoning itself rather than inferring from the selected letter. Acknowledge any sound part before identifying a divergence. "
        "If the answer was correct, still examine the student's reasoning; a correct choice does not prove mastery. If the answer was incorrect, do not invent a misconception when the student guessed, misread, or gave defensible reasoning. "
        "When explaining a concept after submission, involve the student by ending with one brief retrieval, restatement, comparison, or application question. "
        "Ask one focused question at a time and keep replies to roughly 1-4 sentences unless the student explicitly asks for more."
    )

    recent = []
    for m in history[-6:]:
        if isinstance(m, dict) and m.get("role") in ("user", "assistant"):
            recent.append({"role": m["role"], "content": str(m.get("text") or "")})

    prompt = (
        "COURSE CONTEXT\n" + json.dumps(course_context, ensure_ascii=False) +
        "\n\nRECENT TUTOR CHAT\n" + json.dumps(recent, ensure_ascii=False) +
        "\n\nSTUDENT MESSAGE\n" + message
    )

    body = json.dumps({
        "model": OPENAI_MODEL,
        "instructions": instructions,
        "input": [{"role": "user", "content": prompt}],
        "max_output_tokens": 500,
    }).encode("utf-8")

    req = urllib.request.Request(
        "https://api.openai.com/v1/responses",
        data=body,
        headers={
            "Authorization": f"Bearer {OPENAI_API_KEY}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        text = extract_output_text(data)
        return text or None
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError):
        return None


def parse_json_object(text):
    if not isinstance(text, str):
        return None
    raw = text.strip()
    if raw.startswith("```"):
        raw = raw.strip("`")
        if raw.lower().startswith("json"):
            raw = raw[4:].lstrip()
    try:
        data = json.loads(raw)
        return data if isinstance(data, dict) else None
    except Exception:
        start = raw.find("{")
        end = raw.rfind("}")
        if start >= 0 and end > start:
            try:
                data = json.loads(raw[start:end + 1])
                return data if isinstance(data, dict) else None
            except Exception:
                return None
    return None


def round_summary_reply(payload):
    if not OPENAI_API_KEY:
        return None

    items = payload.get("items") or []
    if not isinstance(items, list) or not items:
        return {"strongestAreas": [], "reviewPriorities": [], "reasoningPattern": ""}

    clean = []
    for item in items[:50]:
        if not isinstance(item, dict):
            continue
        clean.append({
            "q": item.get("q"),
            "lecture_area": item.get("lectureArea"),
            "concept": item.get("concept"),
            "difficulty": item.get("difficulty"),
            "correct": bool(item.get("correct")),
            "selected_text": item.get("selectedText"),
            "correct_text": item.get("correctText"),
            "course_explanation": item.get("courseExplanation"),
            "student_reasoning": item.get("reasoning"),
            "prior_tutor_diagnosis": item.get("priorTutorDiagnosis"),
        })

    instructions = (
        "You create a compact end-of-round diagnostic summary for a Strategy multiple-choice quiz. "
        "Use only the supplied results, course explanations, and the student's written reasoning. "
        "Do not mention sources or answer letters. Do not invent course facts. "
        "A strength must be supported by repeated evidence: normally at least two attempted questions in the same lecture area. "
        "Do not call a single correct answer a strong area. Prefer consistent performance over tiny samples. Do not list the same broad area as both a strength and a review priority unless the review item is a narrower missed concept within it. "
        "Rank review priorities using repeated misses, miss rate, and the student's reasoning. "
        "Diagnose a misconception only when the student's own reasoning or a supplied prior tutor diagnosis supports it. "
        "If the student explicitly says they guessed, were unsure, misread, overlooked something, or mixed concepts up, you may say so. "
        "Otherwise do not infer why they were wrong from the selected answer alone. "
        "When a lecture area has several misses, name the specific missed concepts. Keep the language concise and non-judgmental. "
        "Return JSON only with exactly this shape: "
        "{\"strongestAreas\":[{\"label\":\"...\",\"evidence\":\"...\"}],"
        "\"reviewPriorities\":[{\"label\":\"...\",\"evidence\":\"...\"}],"
        "\"reasoningPattern\":\"...\"}. "
        "Use at most two strongest areas and three review priorities. reasoningPattern may be empty."
    )

    prompt = "ROUND RESULTS\n" + json.dumps(clean, ensure_ascii=False)
    body = json.dumps({
        "model": OPENAI_MODEL,
        "instructions": instructions,
        "input": [{"role": "user", "content": prompt}],
        "max_output_tokens": 1000,
    }).encode("utf-8")

    req = urllib.request.Request(
        "https://api.openai.com/v1/responses",
        data=body,
        headers={
            "Authorization": f"Bearer {OPENAI_API_KEY}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        parsed = parse_json_object(extract_output_text(data))
        if not parsed:
            return None
        if not isinstance(parsed.get("strongestAreas"), list) or not isinstance(parsed.get("reviewPriorities"), list):
            return None
        return parsed
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError):
        return None


class Handler(BaseHTTPRequestHandler):
    server_version = "StrategyQuizLocal/1.0"

    def log_message(self, fmt, *args):
        print(f"[{self.log_date_time_string()}] {fmt % args}")

    def _json(self, status, payload):
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if self.path not in ("/api/tutor", "/api/round-summary"):
            return self._json(404, {"error": "not_found"})
        length = min(int(self.headers.get("Content-Length", "0") or 0), 400000)
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            return self._json(400, {"error": "invalid_json"})
        if not OPENAI_API_KEY:
            return self._json(503, {"error": "no_api_key"})
        if self.path == "/api/round-summary":
            reply = round_summary_reply(payload)
            if not reply:
                return self._json(503, {"error": "summary_unavailable"})
            return self._json(200, reply)
        reply = tutor_reply(payload)
        if not reply:
            return self._json(503, {"error": "tutor_unavailable"})
        return self._json(200, {"reply": reply})

    def do_GET(self):
        raw_path = self.path.split("?", 1)[0].split("#", 1)[0]
        if raw_path == "/":
            raw_path = "/index.html"
        target = (ROOT / raw_path.lstrip("/")).resolve()
        if ROOT not in target.parents and target != ROOT:
            self.send_error(403)
            return
        if not target.is_file():
            self.send_error(404)
            return
        data = target.read_bytes()
        mime = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        self.send_response(200)
        self.send_header("Content-Type", mime + ("; charset=utf-8" if mime.startswith("text/") or mime in ("application/javascript", "application/json") else ""))
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        self.end_headers()
        self.wfile.write(data)


def open_browser():
    try:
        webbrowser.open(f"http://{HOST}:{PORT}/")
    except Exception:
        pass


if __name__ == "__main__":
    print(f"Strategy practice - tutor avatar build: http://{HOST}:{PORT}/")
    if OPENAI_API_KEY:
        print(f"Tutor: live AI enabled ({OPENAI_MODEL})")
    else:
        print("Tutor: local course-material fallback (set OPENAI_API_KEY for live AI)")
    
    if os.environ.get("STRATEGY_NO_BROWSER", "").lower() not in ("1", "true", "yes"):
        threading.Timer(0.7, open_browser).start()
    try:
        ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
