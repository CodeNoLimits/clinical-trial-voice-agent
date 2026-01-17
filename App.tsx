
import React, { useState, useRef, useCallback, useEffect } from 'react';
import { GoogleGenAI, LiveServerMessage, Modality, Blob } from '@google/genai';
import { Header } from './components/Header';
import { PulseVisualizer } from './components/PulseVisualizer';
import { TRIAL_PROTOCOLS, SYSTEM_INSTRUCTION } from './constants';
import { TranscriptionItem, AppStatus } from './types';
import { encode, decode, decodeAudioData } from './services/audioProcessing';

const App: React.FC = () => {
  const [status, setStatus] = useState<AppStatus>(AppStatus.IDLE);
  const [transcriptions, setTranscriptions] = useState<TranscriptionItem[]>([]);
  const [selectedTrialId, setSelectedTrialId] = useState<string | null>(null);
  
  // Audio context and session refs
  const inputAudioContextRef = useRef<AudioContext | null>(null);
  const outputAudioContextRef = useRef<AudioContext | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const sourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const sessionRef = useRef<any>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const currentInputTranscriptionRef = useRef('');
  const currentOutputTranscriptionRef = useRef('');

  const scrollRef = useRef<HTMLDivElement>(null);

  // Auto scroll transcriptions
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [transcriptions]);

  const handleStopSession = useCallback(() => {
    if (sessionRef.current) {
      sessionRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    sourcesRef.current.forEach(source => source.stop());
    sourcesRef.current.clear();
    setStatus(AppStatus.IDLE);
  }, []);

  const handleStartSession = async () => {
    if (!process.env.API_KEY) {
      alert("API Key is missing. Please ensure process.env.API_KEY is configured.");
      return;
    }

    try {
      setStatus(AppStatus.CONNECTING);
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      
      inputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      outputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const sessionPromise = ai.live.connect({
        model: 'gemini-2.5-flash-native-audio-preview-12-2025',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } },
          },
          systemInstruction: `${SYSTEM_INSTRUCTION}\n\nUser has selected trial: ${selectedTrialId || 'Not yet selected'}.`,
          outputAudioTranscription: {},
          inputAudioTranscription: {},
        },
        callbacks: {
          onopen: () => {
            setStatus(AppStatus.ACTIVE);
            const source = inputAudioContextRef.current!.createMediaStreamSource(stream);
            const scriptProcessor = inputAudioContextRef.current!.createScriptProcessor(4096, 1, 1);
            
            scriptProcessor.onaudioprocess = (e) => {
              const inputData = e.inputBuffer.getChannelData(0);
              const l = inputData.length;
              const int16 = new Int16Array(l);
              for (let i = 0; i < l; i++) {
                int16[i] = inputData[i] * 32768;
              }
              const pcmBlob: Blob = {
                data: encode(new Uint8Array(int16.buffer)),
                mimeType: 'audio/pcm;rate=16000',
              };
              
              sessionPromise.then((session) => {
                if (sessionRef.current) {
                  session.sendRealtimeInput({ media: pcmBlob });
                }
              });
            };

            source.connect(scriptProcessor);
            scriptProcessor.connect(inputAudioContextRef.current!.destination);
          },
          onmessage: async (message: LiveServerMessage) => {
            // Handle Audio Data
            const base64Audio = message.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
            if (base64Audio && outputAudioContextRef.current) {
              const ctx = outputAudioContextRef.current;
              nextStartTimeRef.current = Math.max(nextStartTimeRef.current, ctx.currentTime);
              const audioBuffer = await decodeAudioData(decode(base64Audio), ctx, 24000, 1);
              const source = ctx.createBufferSource();
              source.buffer = audioBuffer;
              source.connect(ctx.destination);
              source.start(nextStartTimeRef.current);
              nextStartTimeRef.current += audioBuffer.duration;
              sourcesRef.current.add(source);
              source.onended = () => sourcesRef.current.delete(source);
            }

            // Handle Transcription
            if (message.serverContent?.inputTranscription) {
              currentInputTranscriptionRef.current += message.serverContent.inputTranscription.text;
            }
            if (message.serverContent?.outputTranscription) {
              currentOutputTranscriptionRef.current += message.serverContent.outputTranscription.text;
            }

            if (message.serverContent?.turnComplete) {
              const userText = currentInputTranscriptionRef.current;
              const assistantText = currentOutputTranscriptionRef.current;
              
              setTranscriptions(prev => {
                const updated = [...prev];
                if (userText) updated.push({ speaker: 'user', text: userText, timestamp: Date.now() });
                if (assistantText) updated.push({ speaker: 'assistant', text: assistantText, timestamp: Date.now() });
                return updated;
              });

              currentInputTranscriptionRef.current = '';
              currentOutputTranscriptionRef.current = '';
            }

            if (message.serverContent?.interrupted) {
              sourcesRef.current.forEach(s => s.stop());
              sourcesRef.current.clear();
              nextStartTimeRef.current = 0;
            }
          },
          onerror: (e) => {
            console.error("Live API Error:", e);
            setStatus(AppStatus.ERROR);
            handleStopSession();
          },
          onclose: () => {
            setStatus(AppStatus.IDLE);
            handleStopSession();
          }
        }
      });

      sessionRef.current = await sessionPromise;

    } catch (err) {
      console.error("Failed to start session:", err);
      setStatus(AppStatus.ERROR);
    }
  };

  return (
    <div className="min-h-screen flex flex-col max-w-5xl mx-auto border-x border-slate-200 bg-white">
      <Header />

      <main className="flex-1 flex flex-col p-4 md:p-6 space-y-6 overflow-hidden">
        {/* Trial Selection & Welcome */}
        {status === AppStatus.IDLE && (
          <section className="bg-blue-50 border border-blue-100 rounded-xl p-6 text-center">
            <h2 className="text-2xl font-bold text-blue-900 mb-2">Welcome, Clinician.</h2>
            <p className="text-blue-700 mb-6">Select a clinical trial below to begin a voice-guided eligibility screening session.</p>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {TRIAL_PROTOCOLS.map((trial) => (
                <button
                  key={trial.id}
                  onClick={() => setSelectedTrialId(trial.id)}
                  className={`p-4 rounded-lg border text-left transition-all ${
                    selectedTrialId === trial.id 
                      ? 'border-blue-500 bg-blue-100 ring-2 ring-blue-200' 
                      : 'border-slate-200 bg-white hover:border-blue-300'
                  }`}
                >
                  <h3 className="font-bold text-slate-800">{trial.title}</h3>
                  <p className="text-xs text-slate-500 mt-1 uppercase tracking-wider">{trial.nctNumber}</p>
                </button>
              ))}
            </div>

            <button
              disabled={!selectedTrialId}
              onClick={handleStartSession}
              className={`mt-8 px-8 py-3 rounded-full font-bold text-white shadow-lg transition-all ${
                selectedTrialId 
                  ? 'bg-blue-600 hover:bg-blue-700' 
                  : 'bg-slate-300 cursor-not-allowed'
              }`}
            >
              Start Voice Screening
            </button>
          </section>
        )}

        {/* Active Session View */}
        {(status === AppStatus.ACTIVE || status === AppStatus.CONNECTING) && (
          <section className="flex-1 flex flex-col space-y-4 overflow-hidden">
            <div className="flex justify-between items-center bg-slate-100 p-3 rounded-lg border border-slate-200">
              <div className="flex items-center space-x-3">
                <div className={`w-3 h-3 rounded-full ${status === AppStatus.ACTIVE ? 'bg-green-500 animate-pulse' : 'bg-amber-500'}`} />
                <span className="text-sm font-semibold text-slate-700">
                  {status === AppStatus.ACTIVE ? 'Assistant Online' : 'Connecting...'}
                </span>
                <PulseVisualizer isActive={status === AppStatus.ACTIVE} />
              </div>
              <button 
                onClick={handleStopSession}
                className="text-xs font-bold text-red-600 hover:text-red-800 bg-red-50 px-3 py-1 rounded border border-red-200"
              >
                END SESSION
              </button>
            </div>

            {/* Transcription History */}
            <div 
              ref={scrollRef}
              className="flex-1 overflow-y-auto space-y-4 pr-2 custom-scrollbar"
            >
              {transcriptions.length === 0 && status === AppStatus.ACTIVE && (
                <div className="flex justify-center items-center h-full text-slate-400 italic">
                  Waiting for audio... Speak now to begin.
                </div>
              )}
              {transcriptions.map((item, idx) => (
                <div 
                  key={idx} 
                  className={`flex ${item.speaker === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div className={`max-w-[80%] rounded-2xl px-4 py-3 shadow-sm ${
                    item.speaker === 'user' 
                      ? 'bg-blue-600 text-white rounded-br-none' 
                      : 'bg-slate-100 text-slate-800 rounded-bl-none border border-slate-200'
                  }`}>
                    <p className="text-sm leading-relaxed">{item.text}</p>
                    <span className={`text-[10px] mt-1 block opacity-60 ${item.speaker === 'user' ? 'text-right' : 'text-left'}`}>
                      {new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Informational Sidebar for Mobile / Secondary for Desktop */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-4 border-t border-slate-100">
          <div className="space-y-2">
            <h4 className="text-xs font-bold text-slate-400 uppercase tracking-widest">Protocol Check</h4>
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 text-xs">
              <p className="text-slate-600 leading-tight">Assistant checks criteria against <strong>{TRIAL_PROTOCOLS.find(t => t.id === selectedTrialId)?.nctNumber || 'N/A'}</strong> specifications in real-time.</p>
            </div>
          </div>
          <div className="space-y-2">
            <h4 className="text-xs font-bold text-slate-400 uppercase tracking-widest">Privacy Compliance</h4>
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 text-xs">
              <p className="text-slate-600 leading-tight">No PHI is stored. Audio is streamed and processed volatilely for screening evaluation only.</p>
            </div>
          </div>
          <div className="space-y-2">
            <h4 className="text-xs font-bold text-slate-400 uppercase tracking-widest">Bilingual Mode</h4>
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 text-xs">
              <p className="text-slate-600 leading-tight">Seamless switching between <strong>English</strong> and <strong>Français</strong> detected automatically.</p>
            </div>
          </div>
        </section>
      </main>

      {/* Footer Disclaimer */}
      <footer className="p-4 border-t border-slate-100 text-center bg-slate-50">
        <p className="text-[10px] text-slate-400 max-w-2xl mx-auto leading-relaxed uppercase">
          DISCLAIMER: This tool provides preliminary screening based on AI analysis of provided responses. It does not replace professional medical judgment or formal clinical trial site enrollment procedures.
        </p>
      </footer>

      <style>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 6px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: #e2e8f0;
          border-radius: 10px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
          background: #cbd5e1;
        }
      `}</style>
    </div>
  );
};

export default App;
