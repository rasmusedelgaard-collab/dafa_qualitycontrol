// Reference data for the mock: same as the .NET seeder.
import type { DefectCategory, InspectionType, ProductType, Severity, Supplier } from '../types';

export const TYPE_IDS = {
  Incoming: '1b000000-0000-4000-8000-000000000001',
  InLine: '1b000000-0000-4000-8000-000000000002',
  Final: '1b000000-0000-4000-8000-000000000003',
  Outgoing: '1b000000-0000-4000-8000-000000000004',
} as const;

export function seedInspectionTypes(): InspectionType[] {
  return [
    { id: TYPE_IDS.Incoming, code: 'Incoming', name: { en: 'Incoming goods', da: 'Varemodtagelse', pl: 'Kontrola dostaw', it: 'Controllo in accettazione' }, isSystem: true, requiresApproval: true, orderKind: 'Purchase', isActive: true, sortOrder: 1 },
    { id: TYPE_IDS.InLine, code: 'InLine', name: { en: 'In-line', da: 'Proceskontrol', pl: 'Kontrola międzyoperacyjna', it: 'Controllo in linea' }, isSystem: true, requiresApproval: false, orderKind: 'Production', isActive: true, sortOrder: 2 },
    { id: TYPE_IDS.Final, code: 'Final', name: { en: 'Final inspection', da: 'Slutkontrol', pl: 'Kontrola końcowa', it: 'Controllo finale' }, isSystem: true, requiresApproval: true, orderKind: 'Production', isActive: true, sortOrder: 3 },
    { id: TYPE_IDS.Outgoing, code: 'Outgoing', name: { en: 'Outgoing delivery', da: 'Udlevering', pl: 'Kontrola wysyłki', it: 'Controllo spedizione' }, isSystem: true, requiresApproval: true, orderKind: 'Production', isActive: true, sortOrder: 4 },
  ];
}

export const PRODUCT_TYPE_IDS = {
  PROFILE: '2c000000-0000-4000-8000-000000000001',
  TAPE: '2c000000-0000-4000-8000-000000000002',
  GASKET: '2c000000-0000-4000-8000-000000000003',
  MEMBRANE: '2c000000-0000-4000-8000-000000000004',
  MOULDED: '2c000000-0000-4000-8000-000000000005',
} as const;

export function seedProductTypes(): ProductType[] {
  const rows: [keyof typeof PRODUCT_TYPE_IDS, string, string, string, string][] = [
    ['PROFILE', 'Extruded profiles', 'Ekstruderede profiler', 'Profile ekstrudowane', 'Profili estrusi'],
    ['TAPE', 'Foam tapes', 'Skumtape', 'Taśmy piankowe', 'Nastri in schiuma'],
    ['GASKET', 'Die-cut gaskets', 'Stansede pakninger', 'Uszczelki wykrawane', 'Guarnizioni fustellate'],
    ['MEMBRANE', 'Membranes', 'Membraner', 'Membrany', 'Membrane'],
    ['MOULDED', 'Moulded parts', 'Støbte emner', 'Części formowane', 'Parti stampate'],
  ];
  return rows.map(([code, en, da, pl, it], i) => ({ id: PRODUCT_TYPE_IDS[code], code, name: { en, da, pl, it }, isActive: true, sortOrder: i + 1 }));
}

export function seedDefectCatalogue(): DefectCategory[] {
  const data: [string, string, string, string, [string, string, string, string, string, Severity][]][] = [
    ['Dimensions', 'Dimensioner', 'Wymiary', 'Dimensioni', [
      ['DIM-01', 'Out of tolerance', 'Uden for tolerance', 'Poza tolerancją', 'Fuori tolleranza', 'Major'],
      ['DIM-02', 'Wrong length', 'Forkert længde', 'Niewłaściwa długość', 'Lunghezza errata', 'Major'],
      ['DIM-03', 'Wrong profile shape', 'Forkert profilform', 'Niewłaściwy kształt profilu', 'Forma del profilo errata', 'Critical'],
    ]],
    ['Surface and appearance', 'Overflade og udseende', 'Powierzchnia i wygląd', 'Superficie e aspetto', [
      ['SUR-01', 'Scratches or marks', 'Ridser eller mærker', 'Rysy lub ślady', 'Graffi o segni', 'Minor'],
      ['SUR-02', 'Bubbles or porosity', 'Bobler eller porøsitet', 'Pęcherze lub porowatość', 'Bolle o porosità', 'Major'],
      ['SUR-03', 'Contamination', 'Forurening', 'Zanieczyszczenie', 'Contaminazione', 'Major'],
      ['SUR-04', 'Wrong colour', 'Forkert farve', 'Niewłaściwy kolor', 'Colore errato', 'Minor'],
    ]],
    ['Material and function', 'Materiale og funktion', 'Materiał i funkcja', 'Materiale e funzione', [
      ['MAT-01', 'Wrong material', 'Forkert materiale', 'Niewłaściwy materiał', 'Materiale errato', 'Critical'],
      ['MAT-02', 'Poor adhesion', 'Dårlig vedhæftning', 'Słaba przyczepność', 'Scarsa adesione', 'Major'],
      ['MAT-03', 'Hardness out of specification', 'Hårdhed uden for specifikation', 'Twardość poza specyfikacją', 'Durezza fuori specifica', 'Major'],
    ]],
    ['Packaging and labelling', 'Emballage og mærkning', 'Pakowanie i etykietowanie', 'Imballaggio ed etichettatura', [
      ['PAC-01', 'Damaged packaging', 'Beskadiget emballage', 'Uszkodzone opakowanie', 'Imballaggio danneggiato', 'Minor'],
      ['PAC-02', 'Wrong or missing label', 'Forkert eller manglende etiket', 'Błędna lub brak etykiety', 'Etichetta errata o mancante', 'Major'],
      ['PAC-03', 'Wrong quantity', 'Forkert antal', 'Niewłaściwa ilość', 'Quantità errata', 'Major'],
    ]],
  ];
  return data.map(([en, da, pl, it, types], ci) => {
    const id = `3d000000-0000-4000-8000-${(ci + 1).toString().padStart(12, '0')}`;
    return {
      id,
      name: { en, da, pl, it },
      isActive: true,
      sortOrder: ci + 1,
      types: types.map(([code, ten, tda, tpl, tit, sev], ti) => ({
        id: `3e000000-0000-4000-8000-${((ci + 1) * 100 + ti + 1).toString().padStart(12, '0')}`,
        categoryId: id,
        code,
        name: { en: ten, da: tda, pl: tpl, it: tit },
        defaultSeverity: sev,
        isActive: true,
        sortOrder: ti + 1,
      })),
    };
  });
}

export function seedSuppliers(responsibleId: string, responsibleName: string): Supplier[] {
  const rows: [string, string, string][] = [
    ['S-1001', 'Nordic Polymer Supply ApS', 'Denmark'],
    ['S-1002', 'Baltic Rubber Compounds', 'Lithuania'],
    ['S-1003', 'Adhesive Coatings GmbH', 'Germany'],
    ['S-1004', 'Vistula Foam sp. z o.o.', 'Poland'],
    ['S-1005', 'Po Valley Packaging S.r.l.', 'Italy'],
    ['S-1006', 'Tianjin Elastomer Materials Co.', 'China'],
  ];
  return rows.map(([number, name, country], i) => ({
    id: `4f000000-0000-4000-8000-${(i + 1).toString().padStart(12, '0')}`,
    number,
    name,
    country,
    email: `quality@${number.toLowerCase()}.example.com`,
    responsibleUserId: responsibleId,
    responsibleName,
    isActive: true,
  }));
}
