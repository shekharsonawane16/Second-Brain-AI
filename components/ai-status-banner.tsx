"use client";
import { AlertTriangle, RefreshCw, Sparkles } from "lucide-react";
import type { AiStatus } from "@/lib/ai/types";

export function AiStatusBanner({
  status,
  error,
  loading,
  onRefresh
}: {
  status: AiStatus | null;
  error: string | null;
  loading?: boolean;
  onRefresh?: () => void;
}) {
  if (loading) {
    return (
      <div className="card flex items-center gap-2 p-3 text-xs text-muted-foreground">
        <Sparkles size={14} className="text-violet-700 dark:text-violet-400" /> Preparing AI features...
      </div>
    );
  }
  if (error) {
    return (
      <div className="card flex items-start gap-2 border-amber-500/30 bg-amber-500/5 p-3 text-xs">
        <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-700 dark:text-amber-400" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-amber-700 dark:text-amber-300">AI features are temporarily unavailable</p>
          <p className="mt-0.5 text-muted-foreground">Your workspace data is safe. Please try again in a moment.</p>
        </div>
        {onRefresh && (
          <button onClick={onRefresh} className="btn-icon !p-1.5" aria-label="Retry AI availability">
            <RefreshCw size={13} />
          </button>
        )}
      </div>
    );
  }
  if (!status) return null;
  if (!status.configured) {
    return (
      <div className="card flex items-start gap-2 border-amber-500/30 bg-amber-500/5 p-3 text-xs">
        <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-700 dark:text-amber-400" />
        <div>
          <p className="font-semibold text-amber-700 dark:text-amber-300">AI features are taking a short break</p>
          <p className="mt-0.5 text-muted-foreground">
            Your captures, notes and tasks are still saved safely. AI extraction will continue automatically once the service is back.
          </p>
        </div>
      </div>
    );
  }
  return null;
}
