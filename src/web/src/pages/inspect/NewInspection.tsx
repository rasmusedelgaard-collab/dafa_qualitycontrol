import { useCallback, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/api';
import type { Id, Order } from '../../api/types';
import { permissions, qk, useApi, useLookups, useMe, useSites } from '../../app/context';
import { BackButton, Button, Card, CardTitle, EmptyState, Field, NumberValueInput, Scanner, Segmented, Select, SkeletonRows, TextInput, useToast } from '../../components';
import { useI18n, useT, useText } from '../../i18n';
import { formatDate } from '../../lib/dates';
import { formatNumber } from '../../lib/displayFormat';
import { useDebouncedValue } from '../../lib/useDebouncedValue';

/** Start an inspection: type, then the order (scan, search or by hand), checklist and lot size. */
export function NewInspection() {
  const api = useApi();
  const me = useMe();
  const t = useT();
  const text = useText();
  const { language } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();
  const sites = useSites();
  const { inspectionTypes } = useLookups();
  const types = useMemo(() => inspectionTypes.filter((x) => x.isActive).sort((a, b) => a.sortOrder - b.sortOrder), [inspectionTypes]);

  const [typeId, setTypeId] = useState<Id>(types[0]?.id ?? '');
  const type = types.find((x) => x.id === typeId);
  const kind = type?.orderKind === 'Purchase' || type?.orderKind === 'Production' ? type.orderKind : undefined;

  const [order, setOrder] = useState<Order | null>(null);
  const [manual, setManual] = useState(type?.orderKind === 'None');
  const [scanning, setScanning] = useState(false);
  const [query, setQuery] = useState('');
  const deferred = useDebouncedValue(query.trim());
  const [siteId, setSiteId] = useState<Id>(me.siteIds.find((id) => sites.some((s) => s.id === id)) ?? sites[0]?.id ?? '');
  const [orderNo, setOrderNo] = useState('');
  const [itemNo, setItemNo] = useState('');
  const [itemName, setItemName] = useState('');
  const [templateId, setTemplateId] = useState<Id>('');
  const [lotSize, setLotSize] = useState<number | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // "?order=" (an order found in global search): start from that order, with a type that fits it.
  const [params] = useSearchParams();
  const orderParam = params.get('order');
  const [preloaded, setPreloaded] = useState<string | null>(null);
  const preload = useQuery({ queryKey: qk.orders('one', orderParam ?? ''), queryFn: () => api.getOrder(orderParam!), enabled: !!orderParam && preloaded !== orderParam });

  const chooseType = (id: Id) => {
    setTypeId(id);
    const next = types.find((x) => x.id === id);
    if (order && next && next.orderKind !== 'None' && order.kind !== next.orderKind) setOrder(null);
    setManual(next?.orderKind === 'None' && !order);
    setTemplateId('');
    setErrors({});
  };

  const pickOrder = (o: Order) => {
    setOrder(o);
    setManual(false);
    setLotSize(o.quantity);
    setTemplateId('');
    setErrors({});
  };

  if (preload.data && orderParam && preloaded !== orderParam) {
    const o = preload.data;
    setPreloaded(orderParam);
    const fits = type?.orderKind === o.kind ? type : types.find((x) => x.orderKind === o.kind);
    if (fits) setTypeId(fits.id);
    pickOrder(o);
  }

  const orders = useQuery({
    queryKey: qk.orders('search', deferred, kind ?? ''),
    queryFn: () => api.searchOrders({ q: deferred || undefined, kind, pageSize: 8 }),
    enabled: !order && !manual,
  });

  const productTypeCode = order?.productTypeCode ?? null;
  const templates = useQuery({
    queryKey: qk.templates('match', typeId, productTypeCode ?? ''),
    queryFn: () => api.matchTemplates(typeId, productTypeCode),
    enabled: !!typeId && (!!order || manual),
  });
  const chosenTemplate = templateId || templates.data?.[0]?.id || '';

  const onScan = useCallback(
    (code: string) => {
      setScanning(false);
      api.lookupOrder(code).then(
        (found) => {
          const fitting = kind ? found.filter((o) => o.kind === kind) : found;
          if (fitting.length === 1) pickOrder(fitting[0]!);
          else if (fitting.length > 1) setQuery(code);
          else toast.show(t('inspect.scanNoMatch', { code }));
        },
        (e) => toast.error(e),
      );
    },
    [api, kind, t, toast],
  );
  const closeScanner = useCallback(() => setScanning(false), []);

  /** The same rule as the API: an inspection without an order from the ERP needs the order number. */
  const begin = () => {
    if (!order && manual && !orderNo.trim()) {
      setErrors({ orderNo: t('inspect.orderNoRequired') });
      return;
    }
    start.mutate();
  };

  const start = useMutation({
    mutationFn: () =>
      api.createInspection({
        inspectionTypeId: typeId,
        templateId: chosenTemplate,
        orderId: order?.id ?? null,
        siteId: order ? null : siteId,
        orderNo: order ? null : orderNo,
        itemNo: order ? null : itemNo,
        itemName: order ? null : itemName,
        lotSize,
      }),
    onSuccess: (created) => navigate(`/inspections/${created.id}`, { replace: true }),
    onError: (e) => {
      if (e instanceof ApiError && e.status === 400 && e.problem.errors) {
        setErrors(Object.fromEntries(Object.entries(e.problem.errors).map(([k, v]) => [k, (Array.isArray(v) ? v[0] : v) ?? ''])));
      }
      toast.error(e);
    },
  });

  if (!permissions(me).canInspect) {
    return (
      <div className="page">
        <Card pad>
          <EmptyState icon="scan" title={t('inspect.newTitle')} text={t('inspect.noRole')} />
        </Card>
      </div>
    );
  }

  const ready = !!typeId && !!chosenTemplate && (!!order || (manual && !!siteId));

  return (
    <div className="page page--narrow">
      <header className="page-head page-head--stack">
        <BackButton fallback="/" label={t('common.back')} />
        <h1 className="h1">{t('inspect.newTitle')}</h1>
      </header>

      <Card pad>
        <CardTitle>{t('inspect.type')}</CardTitle>
        {types.length <= 6 ? (
          // The language on the cards lets the browser hyphenate long type names correctly.
          <div lang={language}>
            <Segmented mode="radio" look="cards" ariaLabel={t('inspect.type')} options={types.map((x) => ({ value: x.id, label: text(x.name) }))} value={typeId} onChange={chooseType} />
          </div>
        ) : (
          <Select aria-label={t('inspect.type')} options={types.map((x) => ({ value: x.id, label: text(x.name) }))} value={typeId} onChange={(e) => chooseType(e.target.value)} />
        )}
      </Card>

      <Card pad>
        <CardTitle
          action={
            order || manual ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setOrder(null);
                  setManual(false);
                  setTemplateId('');
                }}
              >
                {order ? t('inspect.change') : t('inspect.useOrder')}
              </Button>
            ) : null
          }
        >
          {t('inspect.findOrder')}
        </CardTitle>
        {order ? (
          <OrderCard order={order} />
        ) : manual ? (
          <div className="form-grid">
            {sites.length > 1 ? (
              <Field label={t('common.site')} error={errors.siteId}>
                {(p) => <Select {...p} options={sites.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))} value={siteId} onChange={(e) => setSiteId(e.target.value)} />}
              </Field>
            ) : null}
            <Field label={t('inspect.orderNo')} error={errors.orderNo}>
              {(p) => (
                <TextInput
                  {...p}
                  required
                  aria-required="true"
                  value={orderNo}
                  onChange={(e) => {
                    setOrderNo(e.target.value);
                    if (errors.orderNo) setErrors(({ orderNo: _, ...rest }) => rest);
                  }}
                />
              )}
            </Field>
            <Field label={t('inspect.itemNo')} optional>
              {(p) => <TextInput {...p} value={itemNo} onChange={(e) => setItemNo(e.target.value)} />}
            </Field>
            <Field label={t('inspect.itemName')} optional>
              {(p) => <TextInput {...p} value={itemName} onChange={(e) => setItemName(e.target.value)} />}
            </Field>
          </div>
        ) : (
          <div className="order-finder">
            <div className="order-finder__bar">
              <Button icon="scan" onClick={() => setScanning(true)}>
                {t('inspect.scan')}
              </Button>
              <TextInput type="search" aria-label={t('inspect.searchOrder')} placeholder={t('inspect.searchOrder')} value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
            {errors.orderId ? <p className="field__error">{errors.orderId}</p> : null}
            {orders.isLoading ? (
              <SkeletonRows rows={3} label={t('common.loading')} />
            ) : (orders.data?.items.length ?? 0) === 0 ? (
              <p className="muted">{t('inspect.noOrders')}</p>
            ) : (
              <ul className="pick-list" aria-label={t('inspect.findOrder')}>
                {orders.data!.items.map((o) => (
                  <li key={o.id}>
                    <button type="button" className="pick-list__row" onClick={() => pickOrder(o)}>
                      <span className="pick-list__main">
                        <strong>{o.orderNo}</strong> · {o.itemNo} {o.itemName}
                      </span>
                      <span className="pick-list__meta">
                        {o.siteCode} · {o.supplierName ?? o.customerName ?? ''} · {formatNumber(o.quantity, 2)} {o.unit} {o.plannedEnd ? `· ${formatDate(o.plannedEnd)}` : ''}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <Button variant="ghost" size="sm" onClick={() => setManual(true)}>
              {t('inspect.manual')}
            </Button>
          </div>
        )}
      </Card>

      {order || manual ? (
        <Card pad>
          <CardTitle>{t('inspect.checklist')}</CardTitle>
          {templates.isLoading ? (
            <SkeletonRows rows={2} label={t('common.loading')} />
          ) : (templates.data?.length ?? 0) === 0 ? (
            <p className="muted">{t('inspect.noChecklist')}</p>
          ) : (
            <div className="form-grid">
              <Field label={t('inspect.checklist')} error={errors.templateId}>
                {(p) => <Select {...p} options={templates.data!.map((x) => ({ value: x.id, label: `${x.name} (v${x.version})` }))} value={chosenTemplate} onChange={(e) => setTemplateId(e.target.value)} />}
              </Field>
              <Field label={t('inspect.lotSize')} hint={t('inspect.lotSizeHelp')} error={errors.lotSize}>
                {(p) => <NumberValueInput {...p} decimals={0} value={lotSize} onNumberChange={setLotSize} />}
              </Field>
            </div>
          )}
        </Card>
      ) : null}

      <div className="sticky-actions">
        <Button block icon="check" disabled={!ready} loading={start.isPending} onClick={begin}>
          {t('inspect.start')}
        </Button>
      </div>

      {scanning ? <Scanner title={t('inspect.scanTitle')} help={t('inspect.scanHelp')} unsupported={t('inspect.scanNotSupported')} onResult={onScan} onClose={closeScanner} /> : null}
    </div>
  );
}

function OrderCard({ order }: { order: Order }) {
  const t = useT();
  return (
    <dl className="facts">
      <div>
        <dt>{t('inspect.orderNo')}</dt>
        <dd>
          <strong>{order.orderNo}</strong> · {order.siteCode}
        </dd>
      </div>
      <div>
        <dt>{t('inspect.item')}</dt>
        <dd>
          {order.itemNo} {order.itemName}
        </dd>
      </div>
      {order.supplierName || order.customerName ? (
        <div>
          <dt>{order.supplierName ? t('inspect.supplier') : t('inspect.customer')}</dt>
          <dd>{order.supplierName ?? order.customerName}</dd>
        </div>
      ) : null}
      <div>
        <dt>{t('inspect.lotSize')}</dt>
        <dd>
          {formatNumber(order.quantity, 2)} {order.unit}
        </dd>
      </div>
    </dl>
  );
}
