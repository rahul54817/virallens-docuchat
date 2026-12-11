"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { SendHorizontal } from "lucide-react";
import { useForm, useWatch } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { QUESTION_MAX_CHARS, questionFormSchema, type QuestionFormValues } from "@/lib/validation/chat";

/**
 * Question input. Enter sends, Shift+Enter adds a line. The text is cleared only when `onAsk`
 * reports success, so a failed question can be sent again as is.
 */
export function ChatComposer({
  onAsk,
  disabled = false,
  placeholder = "Ask a question about your documents…",
}: {
  onAsk: (question: string) => Promise<boolean>;
  disabled?: boolean;
  placeholder?: string;
}) {
  const {
    register,
    handleSubmit,
    reset,
    control,
    formState: { errors, isSubmitting },
  } = useForm<QuestionFormValues>({
    resolver: zodResolver(questionFormSchema),
    defaultValues: { question: "" },
  });
  const length = useWatch({ control, name: "question" }).length;

  const submit = handleSubmit(async ({ question }) => {
    if (await onAsk(question)) reset({ question: "" });
  });

  return (
    <form onSubmit={submit} noValidate className="space-y-1.5">
      <div className="flex items-end gap-2 rounded-xl border border-zinc-300 bg-white p-2 shadow-xs focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-zinc-900">
        <label htmlFor="question" className="sr-only">
          Your question
        </label>
        <textarea
          id="question"
          rows={2}
          placeholder={placeholder}
          disabled={disabled || isSubmitting}
          aria-invalid={errors.question ? true : undefined}
          aria-describedby={errors.question ? "question-error" : undefined}
          className="max-h-48 min-h-10 flex-1 resize-y bg-transparent px-2 py-1.5 text-sm text-zinc-900 outline-none placeholder:text-zinc-400 disabled:cursor-not-allowed"
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit();
            }
          }}
          {...register("question")}
        />
        <Button type="submit" loading={isSubmitting} disabled={disabled} aria-label="Send question">
          {!isSubmitting && <SendHorizontal className="size-4" aria-hidden />}
        </Button>
      </div>
      <div className="flex justify-between gap-4 px-1 text-xs">
        <span id="question-error" className="text-red-600">
          {errors.question?.message}
        </span>
        {length > QUESTION_MAX_CHARS * 0.8 && (
          <span className={length > QUESTION_MAX_CHARS ? "text-red-600" : "text-zinc-500"}>
            {length}/{QUESTION_MAX_CHARS}
          </span>
        )}
      </div>
    </form>
  );
}
