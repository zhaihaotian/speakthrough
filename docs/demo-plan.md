# Demo video plan (#BuildHybridAI 2026)

Contest rules for the video: at most 3 minutes (only the first 3 are judged), shows the app working
in Chrome, English (or English subtitles), uploaded to YouTube as **public**, link pasted in the
Devpost form. No profanity anywhere in the video. Judges may judge from the video, images and text
alone, and the hosted app must keep working through judging (Dec 10-16, 2026).

## How it is made

1. **One real take.** The owner does one interview in English on the hosted site
   (speakthrough-ce8dc.web.app), Whisper chosen as the speech engine, headset on. Problem:
   Container With Most Water (brute force, then two pointers: a clear arc). 6-8 minutes is fine.
2. **Recording is automatic.** ffmpeg records the Chrome window (X11, 2560x1440) plus two audio
   tracks: the headset microphone and the headset output (the interviewer's voice). Nothing is
   changed in the system's audio settings.
3. **Editing is done for you.** ffmpeg cuts the take to about 1:45 of interview, speeds up typing
   (3-4x), adds the title card, the flowchart, the report screens and the closing card, and burns
   in English subtitles made from the app's own transcript.
4. **Narration** for the intro and the "how it works" part: a Gemini TTS voice different from the
   interviewer's (or the owner's own voice, read from the script below).
5. **Upload:** YouTube, public, title "Speakthrough: practice coding interviews out loud (Gemini
   Nano + Gemini, Firebase AI Logic)". Done in the owner's Chrome after they say go.

## Storyboard (3:00)

| Time | Screen | What it shows |
|---|---|---|
| 0:00-0:12 | Title card | Coding interviews are spoken; most people practice in silence. Speakthrough is an interviewer you talk to. |
| 0:12-0:25 | Setup page | Gemini Nano ready, Whisper on the GPU connected, pick a problem, Start. |
| 0:25-0:40 | Interview | The interviewer reads the problem; a clarifying question gets a direct answer. |
| 0:40-1:00 | Interview | Brute force and its cost; the interviewer asks whether it can be faster. |
| 1:00-1:15 | Interview | "I'm stuck, can I get a hint?": one hint, only when asked. |
| 1:15-1:35 | Editor (fast) | Code, Run, a failing test; the interviewer points at the line. |
| 1:35-1:50 | Interview | "I think I'm done": the interviewer runs the hidden tests, they pass, a follow-up question. |
| 1:50-2:00 | Interview | Stuck on a word, said in Chinese; the English way to say it appears. |
| 2:00-2:25 | Report | Coaching for every turn (what you meant, a better way to say it), code review. |
| 2:25-2:50 | Flowchart | Nano on the computer (hears, cleans, coaches) + Gemini 3.8 Flash in the cloud (one call per turn returns reply + action), Firebase AI Logic hybrid modes, App Check, Remote Config, Firestore, Auth. |
| 2:50-3:00 | Closing card | Try it: speakthrough-ce8dc.web.app · open source on GitHub. |

## Narration (only over the title, setup, report and flowchart parts)

- 0:00: "Coding interviews are spoken. You explain your thinking out loud, in English, while someone
  watches. Most of us practice in silence. Speakthrough is an interviewer you can talk to."
- 0:12: "Setup gets everything ready first: Gemini Nano in Chrome, the microphone, Python, and the ear
  you choose: Whisper on your own GPU, or Gemini Nano."
- 2:00: "When the interview ends, Gemini writes the report: a code review, scores, and for every turn,
  what you meant and a more natural way to say it."
- 2:25: "One Gemini 3.8 Flash call per turn decides the reply and the next action, through Firebase AI
  Logic in the cloud. On your computer, Gemini Nano cleans every turn with the problem's words and
  writes live English tips, through Firebase AI Logic on device. App Check, Remote Config, Firestore
  and Authentication hold it together."
- 2:50: "Speakthrough. Practice the interview you will actually have: out loud."

## What the owner says in the take (a guide, not a script to read)

1. Ask one clarifying question about the input (for example whether heights can be zero).
2. Explain the brute force: check every pair, O(n^2) time.
3. When asked for something faster: "I'm stuck, can I get a hint?"
4. Explain two pointers in your own words, write the code, press Run.
5. Say "I think I'm done, is it correct?"
6. Answer the follow-up question.
7. Once, say a word you don't know in Chinese (for example 枚举) and ask how to say it in English.
8. When the interviewer wraps up, say you have no more questions.
