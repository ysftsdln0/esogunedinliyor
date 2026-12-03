"use client";

import type { PersonNameField } from "@/lib/person-name";
import { MAX_PERSON_NAME_LENGTH } from "@/lib/person-name";
import type { PersonNameErrors } from "@/lib/upload-form";
import * as ui from "@/components/upload/ui";

interface PersonNameFieldsProps {
  /** Alan kimliklerinin öneki; aynı sayfada iki kez kullanılmaz ama adım başına ayrı tutulur. */
  idPrefix: string;
  firstName: string;
  lastName: string;
  errors: PersonNameErrors;
  disabled?: boolean;
  /** 1. adımda hata metni ekran okuyucuya hemen okunur (`role="alert"`). */
  announceErrors?: boolean;
  onChange: (field: PersonNameField, value: string) => void;
}

const FIELDS: readonly { field: PersonNameField; label: string; autoComplete: string }[] = [
  { field: "firstName", label: "Adın", autoComplete: "given-name" },
  { field: "lastName", label: "Soyadın", autoComplete: "family-name" },
];

/**
 * İsteğe bağlı ad ve soyad. İkisi de boş bırakılabilir; biri dolu diğeri boş
 * olabilir. Değerler yalnızca yönetici panelinde görünür.
 */
export function PersonNameFields({
  idPrefix,
  firstName,
  lastName,
  errors,
  disabled = false,
  announceErrors = false,
  onChange,
}: PersonNameFieldsProps) {
  const values: Record<PersonNameField, string> = { firstName, lastName };
  const hintId = `${idPrefix}-name-hint`;

  return (
    <fieldset className="min-w-0 space-y-2.5" data-testid={`${idPrefix}-person-name`}>
      <legend className={ui.label}>
        Adın ve soyadın <span className={ui.optional}>(isteğe bağlı)</span>
      </legend>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        {FIELDS.map(({ field, label, autoComplete }) => {
          const id = `${idPrefix}-${field}`;
          const error = errors[field];
          const errorId = `${id}-error`;
          return (
            <div key={field} className="min-w-0 space-y-1.5">
              <label htmlFor={id} className="block text-xs font-medium text-cream/80">
                {label}
              </label>
              <input
                id={id}
                name={field}
                type="text"
                value={values[field]}
                disabled={disabled}
                autoComplete={autoComplete}
                autoCapitalize="words"
                spellCheck={false}
                maxLength={MAX_PERSON_NAME_LENGTH}
                aria-invalid={Boolean(error) || undefined}
                aria-describedby={error ? `${errorId} ${hintId}` : hintId}
                onChange={(event) => onChange(field, event.target.value)}
                className={ui.field(error ? "error" : "default", "h-12")}
              />
              {error && (
                <p id={errorId} role={announceErrors ? "alert" : undefined} className={ui.errorText}>
                  {error}
                </p>
              )}
            </div>
          );
        })}
      </div>
      <p id={hintId} className={ui.hint}>
        Adın ve soyadın yalnızca yönetici panelinde görünür; kartında ve paylaşımda yer almaz.
      </p>
    </fieldset>
  );
}
