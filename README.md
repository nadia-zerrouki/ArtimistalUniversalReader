# Artimistal Universal Reader

A reading and listening app for any book or document. It opens Word, PDF, ePub, HTML, Markdown and text files and Google Docs, shows each as one continuous text, and reads it aloud from start to finish. It installs on a phone or computer and works offline.

There is no AI service, server or build step. No book text or audio is stored in this repository.

## Files

- `index.html`, `style.css`: the page and its look
- `app.js`: library, reading, listening, find, bookmarks, notes, editing, syncing
- `topbar.css`: the top bar and menu; the same file as in BOWsReader, so change both together
- `store.js`: storage on the device, sentence splitting, merging changes between devices
- `import.js`, `vendor/`: turning files into text (mammoth 1.9.0, JSZip 3.10.1, PDF.js 3.11.174)
- `google.js`: Google sign-in, file chooser, reading and saving Drive files
- `audio.js`, `voice-worker.js`: making, storing and playing book audio with the Kokoro voice
- `config.js`: the Google client ID (not a secret)
- `sw.js`, `manifest.webmanifest`, icons: make it installable and available offline

## How it works

- Google permissions are limited to files picked in the app or made by it (`drive.file`) and its own notes (`drive.appdata`). Picked files are never changed.
- Drive layout: `Artimistal Universal Reader / Library / <Title> /` holds `<Title> - Text.txt` and `<Title> - Audio - Part 01.mp3`, `Part 02.mp3` and so on.
- Audio is stored in parts of about half an hour that play as one. Where a part ends depends on the text around it, so an edit replaces only the part it is in, and only changed sentences are spoken again.
- A sentence list is stored inside each MP3, so highlighting stays exact. Changing how `store.js` splits sentences marks existing audio as out of date.
- The newest change wins between devices, separately for each book's title, text, place and bookmarks.
- This site shares its web address with other apps, so all storage names start with `aur:` or `artimistal`.
- After changing any file, raise the number in `sw.js`.

## Tests

`tests/test_app.py` runs the app against a pretend Google with made-up text. `TEST_FILES` is a folder holding `word.docx`, `e.epub`, `h.html`, `m.md`, `p.pdf`, `Big & Long.txt` and `tone.mp3`.

## To do later

- Make the home, privacy and terms pages properly. The current ones are quick versions, written so the Google sign-in could be published. Have the terms and privacy pages checked before the app is offered to other people.
