IMPORTANT: This build uses http://127.0.0.1:8791/ so it cannot accidentally connect to an older quiz server on port 8787.

If an older quiz is still open, you may close its terminal window, but it does not need to be stopped for this build.

STRATEGY QUIZ - LOCAL WEBSITE

HOW TO START (WINDOWS)
1. Keep all files together in this folder.
2. Double-click start_quiz.bat.
3. Your browser should open automatically at http://127.0.0.1:8791/
4. Keep the terminal window open while you use the quiz.
5. Close the terminal window when you are finished.

You can also run:
  py -3 server.py
or:
  python server.py

QUIZ FEATURES
- The dashboard lists syllabus topics with the number correct on your latest attempts and the total questions in each topic.
- Expand a topic to practise 5 questions where available, all of its questions, or the ones you last answered incorrectly.
- Continue practice appears when you have a paused round. Recommended next suggests an area to work on, and Question history lists past answers.
- Practice overview shows total attempts, accuracy, correct and incorrect answers, and how much of the question bank you have seen.
- Multiple-choice practice in the center.
- Minimal Tutor panel on the right.
- Progress is saved in your browser. Use the same browser profile at http://127.0.0.1:8791/ to keep your existing history and paused rounds.
- JetBrains Mono and Montserrat are bundled for offline use. The site uses Bambino New for other text when it is installed on your device, and DM Sans otherwise.
- Before an answer is submitted, the Tutor uses a Socratic, answer-protecting flow:
  it redirects attention to a relevant concept and asks the student to explain it,
  without confirming options, eliminating choices, or giving the decisive rule.
- If the student does not know the concept before answering, the Tutor asks for a best guess rather than supplying the definition.
- After every submitted answer, including a correct answer, the Tutor asks the student to explain their reasoning. The student can still skip and move on.
- Wrong answers briefly flash the Tutor panel.
- After submission, the Tutor may explain the concept interactively using the stored course explanation.
- The end-of-round table shows the student's explanation exactly as entered.

OPTIONAL LIVE AI TUTOR
The quiz works without an API key. To use the optional live AI Tutor, set the
OPENAI_API_KEY environment variable before starting the server.

With a key, the Tutor privately receives the locked correct answer and course explanation even before submission, but is instructed to use them only to choose a safe supporting concept and prevent answer leakage. After submission, it can diagnose the student's actual written reasoning and explain the concept interactively.

Without a key, the Tutor follows the same no-leak interaction pattern locally using the quiz bank's concept labels, and only uses the stored answer explanation after submission.
