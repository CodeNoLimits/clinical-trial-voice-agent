
export interface TrialProtocol {
  id: string;
  title: string;
  nctNumber: string;
  description: string;
  inclusionCriteria: string[];
  exclusionCriteria: string[];
}

export interface TranscriptionItem {
  speaker: 'user' | 'assistant';
  text: string;
  timestamp: number;
}

export enum AppStatus {
  IDLE = 'IDLE',
  CONNECTING = 'CONNECTING',
  ACTIVE = 'ACTIVE',
  ERROR = 'ERROR'
}

export interface Language {
  code: 'en' | 'fr';
  name: string;
}
