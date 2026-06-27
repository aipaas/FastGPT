declare module 'eld/small' {
  interface LanguageResult {
    language: string;
    getScores: () => Record<string, number>;
    isReliable: () => boolean;
  }

  interface Eld {
    detect(text: string): LanguageResult;
  }

  export const eld: Eld;
}
