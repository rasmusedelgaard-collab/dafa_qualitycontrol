import { useState } from 'react';
import type { AnswerInput, SelfInspection, SelfInspectionAnswer, TemplateItem } from '../../api/types';
import { Card, CardTitle, NumberValueInput, Pill, Segmented, Select, Textarea } from '../../components';
import { useI18n, useText, type MessageKey } from '../../i18n';
import { range, stepOf } from '../../lib/checklist';
import { answerText } from '../../lib/answerText';
import { formatNumber } from '../../lib/displayFormat';
import { ChoiceChips, ColourSlider, CounterInput, DateAnswer, ScaleButtons, StarRating, TimeAnswer } from '../inspect/AnswerInputs';
import { RecordPhotos } from './RecordPhotos';

/** "11.7 – 12.3 mm" from the item's limits (empty without limits). */
function limits(item: TemplateItem): string {
  const unit = item.unit ? ` ${item.unit}` : '';
  const n = (v: number) => formatNumber(v, 4);
  if (item.min !== null && item.max !== null) return `${n(item.min)} – ${n(item.max)}${unit}`;
  if (item.min !== null) return `≥ ${n(item.min)}${unit}`;
  if (item.max !== null) return `≤ ${n(item.max)}${unit}`;
  return '';
}

interface Photos {
  url: (photoId: string) => string;
  onAdd: (file: Blob, itemId: string) => Promise<SelfInspection>;
  onDelete: (photoId: string) => Promise<SelfInspection>;
  onDone: (s: SelfInspection) => void;
}

/**
 * The checklist of a self-inspection, by section: answered by the supplier (editable) or read by
 * DAFA (read-only). Hidden follow-up items are left out; signatures are not asked from suppliers.
 */
export function SelfChecklist({ s, editable, onSave, photos }: { s: SelfInspection; editable: boolean; onSave?: (itemId: string, patch: AnswerInput) => void; photos: Photos }) {
  const text = useText();
  const hidden = new Set(s.hiddenItemIds);
  return (
    <>
      {s.content.sections.map((section) => {
        const items = section.items.filter((i) => !hidden.has(i.id) && i.type !== 'Signature');
        if (items.length === 0) return null;
        return (
          <Card pad key={section.id} className="run-section">
            <CardTitle>{text(section.title)}</CardTitle>
            <ol className="run-items">
              {items.map((item) => (
                <SelfItem key={item.id} s={s} item={item} answer={s.answers.find((a) => a.itemId === item.id)} editable={editable} onSave={(p) => onSave?.(item.id, p)} photos={photos} />
              ))}
            </ol>
          </Card>
        );
      })}
    </>
  );
}

function SelfItem({ s, item, answer, editable, onSave, photos }: { s: SelfInspection; item: TemplateItem; answer: SelfInspectionAnswer | undefined; editable: boolean; onSave: (patch: AnswerInput) => void; photos: Photos }) {
  const { t, language } = useI18n();
  const text = useText();
  const outcome = answer?.outcome ?? 'None';
  const [number, setNumber] = useState<number | null>(answer?.numberValue ?? null);
  const [value, setValue] = useState(answer?.textValue ?? '');
  const [comment, setComment] = useState(answer?.comment ?? '');
  const [commentOpen, setCommentOpen] = useState(false);
  const label = text(item.text);
  const help = text(item.help);
  const limit = limits(item);
  const [low, high] = [text(item.lowLabel), text(item.highLabel)];
  const itemPhotos = s.photos.filter((p) => p.itemId === item.id);

  let control: React.ReactNode = null;
  if (!editable) {
    const shown = answerText(item, answer, language);
    control = item.type === 'Info' ? null : <p className={shown ? 'self-answer' : 'muted'}>{shown || t('self.notAnswered')}</p>;
  } else {
    switch (item.type) {
      case 'PassFail':
        control = (
          <Segmented
            mode="radio"
            block
            ariaLabel={label}
            options={[
              { value: 'Pass', label: t('inspect.pass') },
              { value: 'Fail', label: t('inspect.fail') },
              { value: 'NotApplicable', label: t('inspect.na') },
            ]}
            value={outcome === 'None' ? null : outcome}
            onChange={(v) => onSave({ outcome: v })}
          />
        );
        break;
      case 'YesNo':
        control = <Segmented mode="radio" block ariaLabel={label} options={item.choices.map((c) => ({ value: c.id, label: text(c.text) }))} value={answer?.choices[0] ?? null} onChange={(v) => onSave({ choices: [v] })} />;
        break;
      case 'Measurement':
      case 'Number':
        control = (
          <div className="run-number">
            <NumberValueInput aria-label={label} decimals={3} value={number} onNumberChange={setNumber} onBlur={() => number !== (answer?.numberValue ?? null) && onSave({ numberValue: number })} />
            {item.unit ? <span className="muted">{item.unit}</span> : null}
          </div>
        );
        break;
      case 'Counter':
        control = <CounterInput label={label} value={answer?.numberValue ?? null} unit={item.unit} onChange={(v) => onSave({ numberValue: v })} />;
        break;
      case 'Rating':
        control = <StarRating label={label} value={answer?.numberValue ?? null} max={range(item)[1]} onChange={(v) => onSave({ numberValue: v })} />;
        break;
      case 'Scale': {
        const [min, max] = range(item);
        control = <ScaleButtons label={label} value={answer?.numberValue ?? null} min={min} max={max} passMark={item.passThreshold} lowLabel={low} highLabel={high} onChange={(v) => onSave({ numberValue: v })} />;
        break;
      }
      case 'Slider': {
        const [min, max] = range(item);
        control = <ColourSlider label={label} value={answer?.numberValue ?? null} min={min} max={max} step={stepOf(item)} passMark={item.passThreshold} lowLabel={low} highLabel={high} onChange={(v) => onSave({ numberValue: v })} />;
        break;
      }
      case 'Text':
        control = <Textarea aria-label={label} rows={2} value={value} onChange={(e) => setValue(e.target.value)} onBlur={() => value !== (answer?.textValue ?? '') && onSave({ textValue: value })} />;
        break;
      case 'Date':
        control = <DateAnswer label={label} value={answer?.textValue ?? null} onChange={(v) => onSave({ textValue: v })} />;
        break;
      case 'Time':
        control = <TimeAnswer label={label} value={answer?.textValue ?? null} onChange={(v) => onSave({ textValue: v })} />;
        break;
      case 'SingleChoice':
        control =
          item.choices.length <= 4 ? (
            <Segmented mode="radio" block ariaLabel={label} options={item.choices.map((c) => ({ value: c.id, label: text(c.text) }))} value={answer?.choices[0] ?? null} onChange={(v) => onSave({ choices: [v] })} />
          ) : (
            <Select aria-label={label} placeholder="" options={item.choices.map((c) => ({ value: c.id, label: text(c.text) }))} value={answer?.choices[0] ?? ''} onChange={(e) => onSave({ choices: e.target.value ? [e.target.value] : [] })} />
          );
        break;
      case 'MultiChoice':
        control = <ChoiceChips label={label} options={item.choices.map((c) => ({ id: c.id, label: text(c.text), fail: c.isFail }))} value={answer?.choices ?? []} onChange={(v) => onSave({ choices: v })} />;
        break;
    }
  }
  const needsPhoto = editable && (item.photoRequired || (outcome === 'Fail' && item.photoOnFail)) && itemPhotos.length === 0;

  return (
    <li className={`run-item${outcome === 'Fail' ? ' run-item--fail' : outcome === 'Pass' && item.type !== 'Info' ? ' run-item--pass' : ''}`}>
      <div className="run-item__head">
        <span className="run-item__text">
          {label}
          {item.required && item.type !== 'Info' ? <span className="run-item__req"> *</span> : null}
        </span>
        {outcome === 'Fail' ? (
          <Pill small tone={item.severity === 'Minor' ? 'amber' : 'red'}>
            {t(`severity.${item.severity}` as MessageKey)}
          </Pill>
        ) : outcome === 'Pass' && item.type !== 'PassFail' && item.type !== 'Info' ? (
          <Pill small tone="green">
            {t('inspect.pass')}
          </Pill>
        ) : null}
      </div>
      {help ? <p className="caption">{help}</p> : null}
      {limit ? (
        <p className="caption">
          {t('inspect.limits')}: {limit}
          {item.nominal !== null ? ` · ${t('inspect.nominal')}: ${formatNumber(item.nominal, 4)}${item.unit ? ` ${item.unit}` : ''}` : ''}
        </p>
      ) : null}
      {control}
      {needsPhoto ? <p className="run-item__need">{item.photoRequired ? t('inspect.photoAlways') : t('inspect.photoRequired')}</p> : null}
      {editable || itemPhotos.length ? (
        <RecordPhotos photos={itemPhotos} url={photos.url} editable={editable} onAdd={(file) => photos.onAdd(file, item.id)} onDelete={photos.onDelete} onDone={photos.onDone} testId={`self-photo-${item.id}`} />
      ) : null}
      {!editable ? (
        answer?.comment ? <p className="caption self-comment">“{answer.comment}”</p> : null
      ) : item.type === 'Text' ? null : commentOpen || answer?.comment ? (
        <Textarea aria-label={t('inspect.comment')} placeholder={t('inspect.comment')} rows={2} value={comment} onChange={(e) => setComment(e.target.value)} onBlur={() => comment !== (answer?.comment ?? '') && onSave({ comment })} />
      ) : (
        <button type="button" className="link-button" onClick={() => setCommentOpen(true)}>
          {t('inspect.addComment')}
        </button>
      )}
    </li>
  );
}
