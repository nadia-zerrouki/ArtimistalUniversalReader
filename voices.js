// The voices offered in both readers. This file is the same in BOWsReader and Artimistal Universal Reader; change both together.
// "sound" is how the voice sounds and "speech" is how it speaks; mixing them makes a new voice.
window.VOICES = (() => {
  const v = (id, name, about, british) => ({ id, name, about, sound: { [id]: 1 }, speech: { [id]: 1 }, speed: 1, british: !!british });
  // Chosen by ear. Any other Kokoro voice can be added with one line.
  return [
    v("af_heart", "Heart", "American woman"),
    v("af_bella", "Bella", "American woman"),
    v("af_nova", "Nova", "American woman"),
    v("af_sky", "Sky", "American woman"),
    v("af_jessica", "Jessica", "American woman"),
    v("bf_emma", "Emma", "British woman", true),
    v("bf_isabella", "Isabella", "British woman", true),
    v("bf_lily", "Lily", "British woman", true),
    v("am_michael", "Michael", "American man"),
    v("am_fenrir", "Fenrir", "American man"),
    { id: "mix_michael_fenrir", name: "Michael and Fenrir", about: "American man", sound: { am_michael: 0.7, am_fenrir: 0.3 }, speech: { am_fenrir: 1 }, speed: 0.97 },
    v("am_echo", "Echo", "American man"),
    v("bm_george", "George", "British man", true),
    v("bm_fable", "Fable", "British man", true),
    v("bm_daniel", "Daniel", "British man", true)
  ];
})();
