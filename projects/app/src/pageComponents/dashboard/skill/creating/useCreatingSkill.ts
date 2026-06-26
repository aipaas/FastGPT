import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchEventSource } from '@fortaine/fetch-event-source';
import type { CreateSkillBody } from '@fastgpt/global/core/agentSkills/api';
import { SseResponseEventEnum } from '@fastgpt/global/core/workflow/runtime/constants';
import { getWebReqUrl } from '@fastgpt/web/common/system/utils';

export type SkillCreationPhase = 'validating' | 'generating' | 'packaging' | 'saving';

export type StepKey = SkillCreationPhase;

export interface StepState {
  key: StepKey;
  label: string;
  status: 'pending' | 'active' | 'done' | 'error';
  message?: string;
}

export type ProgressPhase = 'idle' | 'connecting' | 'progress' | 'done' | 'error';

const INITIAL_STEPS: StepState[] = [
  { key: 'validating', label: 'validating', status: 'pending' },
  { key: 'generating', label: 'generating', status: 'pending' },
  { key: 'packaging', label: 'packaging', status: 'pending' },
  { key: 'saving', label: 'saving', status: 'pending' }
];

interface UseCreatingSkillOptions {
  onDone?: (skillId: string) => void;
  onError?: (error: string) => void;
}

export const useCreatingSkill = (options?: UseCreatingSkillOptions) => {
  const [phase, setPhase] = useState<ProgressPhase>('idle');
  const [steps, setSteps] = useState<StepState[]>(INITIAL_STEPS);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [skillId, setSkillId] = useState<string | null>(null);
  const [generatedPreview, setGeneratedPreview] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const updateStepStatus = useCallback(
    (key: StepKey, status: StepState['status'], message?: string) => {
      setSteps((prev) => prev.map((s) => (s.key === key ? { ...s, status, message } : s)));
    },
    []
  );

  // Auto-mark previous steps as done when a new step becomes active
  useEffect(() => {
    const activeIdx = steps.findIndex((s) => s.status === 'active');
    if (activeIdx > 0) {
      setSteps((prev) =>
        prev.map((s, i) =>
          i < activeIdx && s.status === 'pending' ? { ...s, status: 'done' as const } : s
        )
      );
    }
  }, [steps]);

  const start = useCallback(
    (data: CreateSkillBody) => {
      // Reset
      setPhase('connecting');
      setProgress(0);
      setError(null);
      setSkillId(null);
      setGeneratedPreview(null);
      setSteps(INITIAL_STEPS.map((s) => ({ ...s, status: 'pending' as const })));

      const controller = new AbortController();
      abortRef.current = controller;

      fetchEventSource(getWebReqUrl('/api/core/agentSkills/create/stream'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        signal: controller.signal,
        openWhenHidden: true,
        async onopen(res) {
          if (!res.ok || res.status !== 200) {
            const text = await res.text().catch(() => '');
            throw new Error(text || `HTTP ${res.status}`);
          }
        },
        onmessage({ event, data: raw }) {
          if (raw === '[DONE]') return;

          let parsed: any;
          try {
            parsed = JSON.parse(raw);
          } catch {
            return;
          }

          if (event === SseResponseEventEnum.skillProgress) {
            const { phase: p, progress: prog, preview } = parsed;
            if (typeof prog === 'number') setProgress(prog);
            setPhase('progress');
            if (p) updateStepStatus(p as StepKey, 'active');
            if (preview) setGeneratedPreview(preview as string);
          } else if (event === SseResponseEventEnum.skillDone) {
            const { skillId: id } = parsed;
            setSkillId(id);
            setProgress(100);
            setSteps((prev) => prev.map((s) => ({ ...s, status: 'done' as const })));
            setPhase('done');
            options?.onDone?.(id);
          } else if (event === SseResponseEventEnum.error) {
            const msg = parsed.message || 'Unknown error';
            setError(msg);
            setPhase('error');
            setSteps((prev) =>
              prev.map((s) =>
                s.status === 'active' ? { ...s, status: 'error' as const, message: msg } : s
              )
            );
            options?.onError?.(msg);
          }
        },
        onclose() {
          // If we never got a done event but the connection closed, that's unexpected
          setPhase((prev) => {
            if (prev === 'done' || prev === 'error' || prev === 'idle') return prev;
            return 'error';
          });
        },
        onerror(err) {
          setError(err.message || 'Connection error');
          setPhase('error');
          options?.onError?.(err.message || 'Connection error');
          // Stop retrying
          throw err;
        }
      });
    },
    [updateStepStatus, options]
  );

  const retry = useCallback((data: CreateSkillBody) => start(data), [start]);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    setPhase('idle');
    setProgress(0);
    setSteps(INITIAL_STEPS);
    setError(null);
    setSkillId(null);
    setGeneratedPreview(null);
  }, []);

  return {
    phase,
    steps,
    progress,
    error,
    skillId,
    generatedPreview,
    start,
    retry,
    cancel
  };
};
