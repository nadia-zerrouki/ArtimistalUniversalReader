# Artimistal Universal Reader

A reading and listening app for any book or document. It opens Word, PDF, ePub, HTML, Markdown and text files and Google Docs, shows each as one continuous text, and reads it aloud from start to finish. It installs on a phone or computer and works offline.

There is no AI service, server or build step. No book text or audio is stored in this repository.

## Files

- `index.html`, `style.css`: the page and its look
- `topbar.css`, `voices.js`, `voice-worker.js`: the top bar, menu and player; the list of voices; the voice engine. **These three are the same files as in BOWsReader. Change both together**
- `app.js`: library, reading, listening, find, bookmarks, notes, editing, syncing
- `store.js`: storage on the device, sentence splitting, merging changes between devices
- `import.js`, `vendor/`: turning files into text (mammoth 1.9.0, JSZip 3.10.1, PDF.js 3.11.174)
- `google.js`: Google sign-in, file chooser, reading and saving Drive files
- `audio.js`: making, storing and playing book audio with the Kokoro voice
- `config.js`: the Google client ID (not a secret)
- `sw.js`, `manifest.webmanifest`, icons: make it installable and available offline

## How it works

- Google permissions are limited to files picked in the app or made by it (`drive.file`) and its own notes (`drive.appdata`). Picked files are never changed.
- Drive layout: `Artimistal Universal Reader / Library / <Title> /` holds `<Title> - Text.txt` and `<Title> - Audio - Part 01.mp3`, `Part 02.mp3` and so on.
- Audio is stored in parts of about half an hour that play as one. Where a part ends depends on the text around it, so an edit replaces only the part it is in, and only changed sentences are spoken again.
- A sentence list is stored inside each MP3, so highlighting stays exact. Changing how `store.js` splits sentences marks existing audio as out of date.
- The newest change wins between devices, separately for each book's title, text, place and bookmarks.
- This site shares its web address with other apps, so all storage names start with `aur:` or `artimistal`.
- Picking a voice only tries it. Once it is used, existing audio is out of date but still plays, and is replaced part by part.

## Tests

`tests/test_app.py` runs the app against a pretend Google with made-up text. `TEST_FILES` is a folder holding `word.docx`, `e.epub`, `h.html`, `m.md`, `p.pdf`, `Big & Long.txt` and `tone.mp3`.

## Releasing

1. Run `tests/test_app.py`.
2. Raise the number in `sw.js`, and add any new file to its list.
3. If a shared file changed, copy it to BOWsReader and release that one too.
4. Push to `main`. It is live in a few minutes.
5. Update the documents in Drive (technical spec, guide if a screen changed, enhancement log), the code zip there, and Claude's safety copy.

## To do later

- Make the home, privacy and terms pages properly. The current ones are quick versions, written so the Google sign-in could be published. Have the terms and privacy pages checked before the app is offered to other people.

## Copyright

Copyright 2026 Nadia Zerrouki. All rights reserved. No licence is granted. See `LICENSE`.
