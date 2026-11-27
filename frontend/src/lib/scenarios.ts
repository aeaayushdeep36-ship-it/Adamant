/**
 * Real-audio call scenarios stored in frontend/public/audio/.
 * Zero hardcoded acoustic scores or pre-baked risk numbers:
 * live Web Audio DSP + Gemini Flash-Lite + Bayesian Risk Engine evaluate
 * the actual playing audio stream in real time.
 */

export interface CallScenario {
  id: string;
  label: string;
  title: string;
  audioUrl: string;
  /** Used strictly as offline/local-fallback caption when no Worker/STT is active */
  offlineCaption: string;
}

export const CALL_SCENARIOS: CallScenario[] = [
  {
    id: 'cloned-grandparent',
    label: 'Cloned Emergency',
    title: 'Cloned-Voice Family Emergency',
    audioUrl: '/audio/cloned-emergency.mp3',
    offlineCaption:
      'Grandma, it is me, Aarav. My voice sounds strange because I broke my nose in a car accident. Please do not tell Mom or Dad yet, I am so embarrassed and the police took my phone. The lawyer says I need ₹45,000 sent right now by UPI transfer or gift cards for bail within 10 minutes. Stay on the line!',
  },
  {
    id: 'human-otp-bank',
    label: 'OTP Scam',
    title: 'Bank Fraud, OTP & AnyDesk Scam',
    audioUrl: '/audio/otp-bank-scam.mp3',
    offlineCaption:
      'Hello, this is Officer Verma calling from your bank fraud department regarding account 4491 8820 3319. An unauthorized transfer of $3,200 is pending immediately. Do not hang up and download AnyDesk so we can block it. To cancel the transaction right now, read me the 6-digit OTP code 849201 we just sent to your phone.',
  },
  {
    id: 'digital-arrest-cbi',
    label: 'Digital Arrest',
    title: 'Digital Arrest Authority Threat',
    audioUrl: '/audio/digital-arrest.mp3',
    offlineCaption:
      'This is Inspector Rao from CBI Cyber Cell. A parcel linked to your Aadhaar was seized by customs. You are under digital arrest. Go to a quiet room, lock the door, and do not tell anyone else. Stay on video and transfer ₹1,50,000 via RTGS immediately for court verification or a warrant will be executed.',
  },
  {
    id: 'genuine-family-stress',
    label: 'Family Call',
    title: 'Genuine Stressed Family Call',
    audioUrl: '/audio/benign-family-call.mp3',
    offlineCaption:
      'Hi Grandma, sorry I am rushing—my train was delayed and I left my charger at your house. Can you leave the spare key with Aunt Priya? I will swing by around 7 PM after work. Call me back on my regular number tonight, love you!',
  },
];
