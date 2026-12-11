import { useId, type InputHTMLAttributes, type Ref } from "react";

interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string;
  hint?: string;
  ref?: Ref<HTMLInputElement>;
}

/** Labelled input with an accessible error message. Works with react-hook-form's register(). */
export function TextField({ label, error, hint, id, className = "", ref, ...props }: TextFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const messageId = `${inputId}-message`;
  const message = error ?? hint;

  return (
    <div className="space-y-1.5">
      <label htmlFor={inputId} className="block text-sm font-medium text-zinc-800">
        {label}
      </label>
      <input
        id={inputId}
        ref={ref}
        aria-invalid={error ? true : undefined}
        aria-describedby={message ? messageId : undefined}
        className={`block w-full rounded-lg border bg-white px-3 py-2 text-sm text-zinc-900 shadow-xs placeholder:text-zinc-400 focus:outline-2 focus:outline-offset-1 ${
          error ? "border-red-400 focus:outline-red-500" : "border-zinc-300 focus:outline-zinc-900"
        } ${className}`}
        {...props}
      />
      {message && (
        <p id={messageId} className={`text-xs ${error ? "text-red-600" : "text-zinc-500"}`}>
          {message}
        </p>
      )}
    </div>
  );
}
