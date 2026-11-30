import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LANGUAGES, type Text } from '../../api/types';
import { qk, useApi } from '../../app/context';
import { Button, Card, CardTitle, ErrorState, Field, SkeletonRows, Textarea, useToast } from '../../components';
import { fieldErrors } from '../../lib/errors';

const LANGUAGE_NAMES: Record<string, string> = { en: 'English', da: 'Danish', pl: 'Polish', it: 'Italian' };

/** Admin: the supplier escalation process shown on every CAPA with a supplier, in four languages. */
export function CapaSection() {
  const api = useApi();
  const current = useQuery({ queryKey: qk.capas('escalation-text'), queryFn: () => api.getSupplierEscalationText() });

  return (
    <Card pad>
      <CardTitle>Supplier escalation</CardTitle>
      <p className="muted settings-intro">
        How to escalate a CAPA to the supplier. The text is shown on every CAPA with a supplier, in the reader&apos;s language (English when a translation is empty), with a button to copy it.
        Nothing is sent to the supplier by the app.
      </p>
      {current.isError ? <ErrorState onRetry={() => void current.refetch()} /> : current.data ? <EscalationForm initial={current.data.text} /> : <SkeletonRows rows={4} label="Loading" />}
    </Card>
  );
}

function EscalationForm({ initial }: { initial: Text }) {
  const api = useApi();
  const client = useQueryClient();
  const toast = useToast();
  const [text, setText] = useState<Text>({ ...initial });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: (value: Text) => api.saveSupplierEscalationText(value),
    onSuccess: (saved) => {
      setErrors({});
      client.setQueryData(qk.capas('escalation-text'), saved);
      setText({ ...saved.text });
      toast.show('Escalation text saved.');
    },
    onError: (e) => {
      const fields = fieldErrors(e);
      setErrors(fields);
      if (Object.keys(fields).length === 0) toast.error(e);
    },
  });

  return (
    <form
      className="capa-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(text);
      }}
    >
      {LANGUAGES.map(({ code }) => (
        <Field key={code} label={`Escalation process (${LANGUAGE_NAMES[code]})`} optional={code !== 'en'} error={errors[code] ?? errors[`text.${code}`]}>
          {(p) => <Textarea {...p} rows={6} value={text[code] ?? ''} onChange={(e) => setText({ ...text, [code]: e.target.value })} />}
        </Field>
      ))}
      <div>
        <Button type="submit" icon="check" loading={save.isPending}>
          Save
        </Button>
      </div>
    </form>
  );
}
