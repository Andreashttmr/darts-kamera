// Deutsche Sprachausgabe über die im Gerät eingebaute Stimme (offline möglich).
export class Speaker {
  constructor() {
    this.enabled = true;
    this.voice = null;
    this.synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
    const pick = () => {
      const vs = this.synth?.getVoices?.() || [];
      this.voice = vs.find((v) => v.lang === 'de-DE' && /Anna|Helena|Markus|Google/.test(v.name)) || vs.find((v) => v.lang?.startsWith('de')) || null;
    };
    if (this.synth) { pick(); this.synth.onvoiceschanged = pick; }
  }
  /** Muss einmal aus einem Tipp heraus aufgerufen werden (iOS). */
  unlock() {
    if (!this.synth) return;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    u.lang = 'de-DE';
    this.synth.speak(u);
  }
  say(text) {
    if (!this.enabled || !this.synth || !text) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'de-DE';
    if (this.voice) u.voice = this.voice;
    u.rate = 1.05;
    this.synth.speak(u);
  }
  cancel() { this.synth?.cancel(); }
}
