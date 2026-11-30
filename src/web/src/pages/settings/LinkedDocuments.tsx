import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import type { DocumentTarget, Id, LinkedDocument } from '../../api/types';
import { qk, useApi, useLookups } from '../../app/context';
import { Button, SearchSelect, useToast } from '../../components';
import { useText } from '../../i18n';
import { DocStatusPill, FileBadge } from '../documents/labels';

/**
 * Release 4 (D1): the instruction documents on a product type, inspection type or item (mockup
 * screen 5). Link an existing document (for chosen inspection types), unlink, or start a new one
 * linked here. An item also lists what it inherits from its product type and the inspection types,
 * and can hide an inherited document. Settings screens stay in English (DECISIONS.md).
 */
export function LinkedDocuments({ target, targetId, name }: { target: DocumentTarget; targetId: Id; name: string }) {
  const api = useApi();
  const text = useText();
  const toast = useToast();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { inspectionTypes } = useLookups();
  const key = qk.documents('linked', target, targetId);
  const linked = useQuery({ queryKey: key, queryFn: () => api.getLinkedDocuments(target, targetId) });
  const [adding, setAdding] = useState(false);
  const [docId, setDocId] = useState('');
  const [types, setTypes] = useState<Id[]>([]);
  const library = useQuery({ queryKey: qk.documents('pick'), queryFn: () => api.getDocuments({ status: 'NotRetired', pageSize: 500 }), enabled: adding });
  const done = () => {
    void client.invalidateQueries({ queryKey: qk.documents() });
  };
  const link = useMutation({
    mutationFn: (v: { documentId: Id; hidden?: boolean; types?: Id[] }) => api.linkDocument(v.documentId, { target, targetId, inspectionTypeIds: target === 'InspectionType' ? [] : (v.types ?? []), hidden: !!v.hidden }),
    onSuccess: (_, v) => {
      done();
      if (!v.hidden) {
        setAdding(false);
        setDocId('');
        setTypes([]);
        toast.show('Document linked.');
      }
    },
    onError: (e) => toast.error(e),
  });
  const unlink = useMutation({ mutationFn: (x: LinkedDocument) => api.unlinkDocument(x.documentId, x.linkId!), onSuccess: done, onError: (e) => toast.error(e) });
  const typeNames = (ids: Id[]) => (ids.length ? ids.map((x) => text(inspectionTypes.find((y) => y.id === x)?.name) || '?').join(', ') : 'All types');
  const rows = linked.data ?? [];
  const direct = rows.filter((x) => x.source === 'Direct' && !x.hidden);
  const hidden = rows.filter((x) => x.source === 'Direct' && x.hidden);
  const inherited = rows.filter((x) => x.source !== 'Direct');
  const groups = [...new Set(inherited.map((x) => `${x.source}|${x.sourceLabel ?? ''}`))];
  const already = new Set(rows.filter((x) => x.source === 'Direct').map((x) => x.documentId));
  const options = (library.data?.items ?? []).filter((d) => !already.has(d.id)).map((d) => ({ value: d.id, label: d.title, hint: d.number }));
  const startNew = () => navigate(`/settings/documents?new=1&target=${target}&targetId=${targetId}`);

  const row = (x: LinkedDocument, action: React.ReactNode) => (
    <li key={`${x.source}-${x.documentId}`} className="doc-linked__row">
      <FileBadge type={x.fileType} />
      <span className="doc-cell__text">
        <Link to={`/settings/documents/${x.documentId}`}>
          <strong>{x.title}</strong>
        </Link>
        <span className="caption">
          {x.number}
          {x.revision ? ` · Rev ${x.revision}` : ''} · {target === 'InspectionType' && x.source === 'Direct' ? 'all product types' : typeNames(x.inspectionTypeIds)}
          {x.requiresRead ? '' : ' · read not required'}
        </span>
      </span>
      <DocStatusPill small status={x.status} />
      {action}
    </li>
  );

  return (
    <section className="doc-linked" aria-label="Instruction documents">
      <div className="doc-linked__head">
        <h3 className="h3">Instruction documents</h3>
        <span className="doc-actions">
          <Button variant="secondary" size="sm" icon="link" onClick={() => setAdding((x) => !x)}>
            {target === 'Item' ? 'Link document' : 'Link existing'}
          </Button>
          <Button size="sm" icon="upload" onClick={startNew}>
            Upload new
          </Button>
        </span>
      </div>
      <p className="caption">
        {target === 'ProductType'
          ? `Shown on every inspection of an item of ${name}, for the inspection types chosen.`
          : target === 'InspectionType'
            ? `Shown on every ${name} inspection, whatever the product type.`
            : 'What an inspector gets for this item, and where each document comes from.'}
      </p>
      {adding ? (
        <div className="doc-linked__add">
          <SearchSelect label="Document" allLabel="Choose a document" options={options} value={docId} onChange={setDocId} />
          {target !== 'InspectionType' ? (
            <fieldset className="doc-sites">
              <legend className="field__label">For inspection types (none chosen = all)</legend>
              {inspectionTypes.map((x) => (
                <label key={x.id} className="check">
                  <input type="checkbox" checked={types.includes(x.id)} onChange={(e) => setTypes((s) => (e.target.checked ? [...s, x.id] : s.filter((y) => y !== x.id)))} />
                  {text(x.name)}
                </label>
              ))}
            </fieldset>
          ) : null}
          <Button size="sm" disabled={!docId} loading={link.isPending} onClick={() => link.mutate({ documentId: docId, types })}>
            Link
          </Button>
        </div>
      ) : null}
      {linked.isLoading ? <p className="muted">Loading…</p> : null}
      {target === 'Item' ? <span className="doc-group__label">On this item</span> : null}
      {direct.length ? (
        <ul className="doc-linked__list">
          {direct.map((x) =>
            row(
              x,
              <Button variant="ghost" size="sm" loading={unlink.isPending && unlink.variables?.documentId === x.documentId} onClick={() => unlink.mutate(x)}>
                Unlink
              </Button>,
            ),
          )}
        </ul>
      ) : !linked.isLoading ? (
        <p className="muted">No document is linked {target === 'Item' ? 'to this item' : 'here'}.</p>
      ) : null}
      {groups.map((g) => {
        const [source, label] = g.split('|');
        return (
          <div key={g}>
            <span className="doc-group__label">
              From {source === 'ProductType' ? 'product type' : 'inspection type'} {label}
            </span>
            <ul className="doc-linked__list">
              {inherited
                .filter((x) => `${x.source}|${x.sourceLabel ?? ''}` === g)
                .map((x) =>
                  row(
                    x,
                    <label className="check doc-linked__hide">
                      <input type="checkbox" checked={false} disabled={link.isPending} onChange={() => link.mutate({ documentId: x.documentId, hidden: true })} />
                      Hide here
                    </label>,
                  ),
                )}
            </ul>
          </div>
        );
      })}
      {hidden.length ? (
        <div>
          <span className="doc-group__label">Hidden on this item</span>
          <ul className="doc-linked__list">
            {hidden.map((x) =>
              row(
                x,
                <Button variant="ghost" size="sm" onClick={() => unlink.mutate(x)}>
                  Show again
                </Button>,
              ),
            )}
          </ul>
        </div>
      ) : null}
      {target === 'Item' ? <p className="caption">Hide a product-type or inspection-type document on this item, for example when the customer's own instruction replaces it.</p> : <p className="caption">A document in review is linked now but reaches inspectors only when it is approved.</p>}
    </section>
  );
}
