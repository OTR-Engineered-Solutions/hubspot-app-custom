import { useContext, useEffect, useState } from 'react';
import {
  hubspot,
  Flex,
  Box,
  Input,
  SearchInput,
  TextArea,
  Select,
  DateInput,
  NumberInput,
  CurrencyInput,
  Button,
  Text,
  Link,
  Alert,
  Divider,
  Heading,
  LoadingSpinner,
  Statistics,
  StatisticsItem,
  Table,
  TableHead,
  TableRow,
  TableHeader,
  TableBody,
  TableCell,
} from '@hubspot/ui-extensions';
import { PageTitle } from '@hubspot/ui-extensions/pages';
import { AppContext } from './HomePage.tsx';

const FN = 'OTRCOSearch_app_function';
const FORM_TITLE = 'Order Entry Request AFT';
const FORM_ID = 'OTR-6F-013';
const FORM_FOOTER = 'Rev A · Nov 12, 2025 · Approver: John King';
const OTHER = '__other__';

const toOptions = (values: string[]) => values.map((v) => ({ label: v, value: v }));

const BRANCHES = toOptions([
  '18-MS', '19-GE', '20-TM', '21-SC', '26-JA', '46-KU', '58-RO', '60-RO', 'AZPX01A-AZ',
  'CD-CD', 'CO01-DN', 'KS01 - Heston', 'KS01-HS', 'KS02 - Heston', 'NE01-NE', 'NE02-NE AF',
  'NEV01 - Evansville', 'R1-RO', 'R2-QY', 'SW-JA', 'TX01-TX',
]);
const SALES_PEOPLE = toOptions([
  'AST', 'BHO', 'BLE', 'BSH', 'CBA', 'CBE', 'CRH', 'EHI', 'GSV',
  'GWH', 'MAR', 'MCO', 'MSK', 'NZA', 'SSU', 'TJE', 'ZPA',
]);
const SHIPPING_TERMS = [
  ...toOptions(['PPD', 'PPD & ADD', 'COLLECT', 'CPU', '3RD PARTY BILL RT']),
  { label: 'Other', value: OTHER },
];

interface Line {
  key: number;
  partNumber: string;
  description: string;
  boxQty: string;
  qty: number;
  price: number | undefined; // blank when no price-code price was found
  cost: number;
  discount: number;
  color: string;
  notes: string;
  priceCode: string; // line's price code ('a'...'z'), defaults to the customer's; '' if none
  codePrices: Record<string, any> | null; // picked product's price per code; null if no product picked
}

const PRICE_CODE_OPTIONS = ['A', 'B', 'C', 'D', 'N', 'O', 'Z'].map((c) => ({ label: c, value: c.toLowerCase() }));

let nextKey = 1;
const blankLine = (code: string | null = null): Line => ({
  key: nextKey++,
  partNumber: '',
  description: '',
  boxQty: '',
  qty: 1,
  price: undefined,
  cost: 0,
  discount: 0,
  color: '',
  notes: '',
  priceCode: code || '',
  codePrices: null,
});

const num = (v: any) => (typeof v === 'number' && !isNaN(v) ? v : 0);
const lineTotal = (l: Line) => num(l.qty) * num(l.price) - num(l.discount);
const lineCost = (l: Line) => num(l.qty) * num(l.cost);
const money = (n: number) =>
  n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

// Company Price Code values are free text ("a", " a", "Price Code A", ...).
// Returns the lower-case code letter, or null if it isn't one of A/B/C/D/N/O/Z.
const PRICE_CODES = ['a', 'b', 'c', 'd', 'n', 'o', 'z'];
const normalizePriceCode = (raw: any): string | null => {
  const v = String(raw ?? '')
    .toLowerCase()
    .replace(/price|code/g, '')
    .replace(/[^a-z0-9]/g, '');
  return PRICE_CODES.includes(v) ? v : null;
};
// The product's price for the company's code; undefined (blank) if either is missing
const priceForCode = (product: any, code: string | null): number | undefined => {
  if (!code) return undefined;
  const raw = product?.codePrices?.[code];
  if (raw === null || raw === undefined || raw === '') return undefined;
  const n = Number(raw);
  return isNaN(n) ? undefined : n;
};

const formatDate = (d: any) =>
  d ? `${String(d.month + 1).padStart(2, '0')}/${String(d.date).padStart(2, '0')}/${d.year}` : '';

// Runs a serverless search a short pause after the user stops typing
const useTypeAhead = (action: string, term: string, extra: Record<string, any> = {}) => {
  const extraKey = JSON.stringify(extra);
  const [results, setResults] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const t = term.trim();
    if (t.length < 2) {
      setResults([]);
      setError('');
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res: any = await hubspot.serverless(FN, { parameters: { ...extra, action, term: t } });
        if (cancelled) return;
        if (res.body.success) {
          setResults(res.body.results);
          setError('');
        } else {
          setError(res.body.error);
        }
      } catch (err: any) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action, term, extraKey]);

  return { results, loading, error, clear: () => setResults([]) };
};

// Two equal columns
const Row = ({ children }: { children: any[] }) => (
  <Flex direction="row" gap="md">
    {children.map((child, i) => (
      <Box key={i} flex={1}>
        {child}
      </Box>
    ))}
  </Flex>
);

// Company type-ahead (name, domain, or OTR Customer Code), same search as the
// original "Find company" field. Shows the picked value read-only once chosen.
const CompanySearchField = ({
  name,
  label,
  placeholder,
  description,
  required,
  selectedValue,
  onPick,
}: {
  name: string;
  label: string;
  placeholder: string;
  description?: string;
  required?: boolean;
  selectedValue: string | null;
  onPick: (c: any) => void;
}) => {
  const [term, setTerm] = useState('');
  const search = useTypeAhead('search', selectedValue === null ? term : '');

  if (selectedValue !== null) {
    return <Input name={name} label={label} required={required} readOnly description={description} value={selectedValue} />;
  }

  return (
    <Flex direction="column" gap="xs">
      <SearchInput
        name={name}
        label={label}
        required={required}
        description={description}
        placeholder={placeholder}
        value={term}
        onInput={(v: string) => setTerm(v)}
        onChange={(v: string) => setTerm(v)}
      />
      {search.loading && <LoadingSpinner size="xs" label="Searching" />}
      {search.error && <Text variant="microcopy">Search failed: {search.error}</Text>}
      {!search.loading && !search.error && term.trim().length >= 2 && search.results.length === 0 && (
        <Text variant="microcopy">No companies match. Try fewer letters or the customer code.</Text>
      )}
      {search.results.length > 0 && (
        <Table bordered={true}>
          <TableHead>
            <TableRow>
              <TableHeader>Company</TableHeader>
              <TableHeader>OTR Customer Code</TableHeader>
              <TableHeader>Domain</TableHeader>
              <TableHeader> </TableHeader>
            </TableRow>
          </TableHead>
          <TableBody>
            {search.results.map((c: any) => (
              <TableRow key={c.id}>
                <TableCell>{c.name || '(no name)'}</TableCell>
                <TableCell>{c.code || '—'}</TableCell>
                <TableCell>{c.domain || '—'}</TableCell>
                <TableCell>
                  <Button
                    size="xs"
                    onClick={() => {
                      setTerm('');
                      search.clear();
                      onPick(c);
                    }}
                  >
                    Select
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Flex>
  );
};

// Customer Email: search contacts by name or email. Contacts associated with
// the selected company are listed first. Picking one fills the email.
const ContactSearchField = ({
  companyId,
  email,
  onPick,
  onClear,
}: {
  companyId: string | null;
  email: string;
  onPick: (c: any) => void;
  onClear: () => void;
}) => {
  const [term, setTerm] = useState('');
  const search = useTypeAhead('searchContacts', email ? '' : term, { companyId: companyId || '' });

  if (email) {
    return (
      <Flex direction="column" gap="xs">
        <Input name="email" label="Customer Email" required readOnly value={email} />
        <Box>
          <Button variant="secondary" size="xs" onClick={onClear}>
            Change contact
          </Button>
        </Box>
      </Flex>
    );
  }

  return (
    <Flex direction="column" gap="xs">
      <SearchInput
        name="email"
        label="Customer Email"
        required
        description={companyId ? "This customer's contacts are listed first." : 'Pick a customer first to see its contacts on top.'}
        placeholder="Search contacts by name or email"
        value={term}
        onInput={(v: string) => setTerm(v)}
        onChange={(v: string) => setTerm(v)}
      />
      {search.loading && <LoadingSpinner size="xs" label="Searching contacts" />}
      {search.error && <Text variant="microcopy">Search failed: {search.error}</Text>}
      {!search.loading && !search.error && term.trim().length >= 2 && search.results.length === 0 && (
        <Text variant="microcopy">No contacts match. Try part of the name or email.</Text>
      )}
      {search.results.length > 0 && (
        <Table bordered={true}>
          <TableHead>
            <TableRow>
              <TableHeader>Name</TableHeader>
              <TableHeader>Email</TableHeader>
              <TableHeader>This customer</TableHeader>
              <TableHeader> </TableHeader>
            </TableRow>
          </TableHead>
          <TableBody>
            {search.results.map((c: any) => (
              <TableRow key={c.id}>
                <TableCell>{`${c.firstName} ${c.lastName}`.trim() || '(no name)'}</TableCell>
                <TableCell>{c.email || '(no email)'}</TableCell>
                <TableCell>{c.associated ? 'Yes' : ''}</TableCell>
                <TableCell>
                  <Button
                    size="xs"
                    disabled={!c.email}
                    onClick={() => {
                      setTerm('');
                      search.clear();
                      onPick(c);
                    }}
                  >
                    Select
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Flex>
  );
};

export const OrderEntryPage = () => {
  const app = useContext(AppContext);
  const portalId = app?.context?.portal?.id;

  const [message, setMessage] = useState<any>(null);
  const [submitting, setSubmitting] = useState(false);

  // Customer
  const [company, setCompany] = useState<any>(null);

  // Order fields
  const [email, setEmail] = useState('');
  const [poNumber, setPoNumber] = useState('');
  const [branch, setBranch] = useState('');
  const [taxNumber, setTaxNumber] = useState('');
  const [shipDate, setShipDate] = useState<any>(null);
  const [salesPerson, setSalesPerson] = useState('');
  const [terms, setTerms] = useState('');
  const [termsOther, setTermsOther] = useState('');
  const [shipTo, setShipTo] = useState('');
  const [blindShipTo, setBlindShipTo] = useState('');
  const [instructions, setInstructions] = useState('');

  // Line items
  const [lines, setLines] = useState<Line[]>([blankLine()]);
  const [activeLine, setActiveLine] = useState<number | null>(null);
  const activePart = lines.find((l) => l.key === activeLine)?.partNumber || '';
  const productSearch = useTypeAhead('searchProducts', activeLine === null ? '' : activePart);

  const updateLine = (key: number, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const priceCode = normalizePriceCode(company?.priceCode);
  const removeLine = (key: number) => {
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== key) : [blankLine(priceCode)]));
    if (activeLine === key) setActiveLine(null);
  };
  const pickProduct = (p: any) => {
    if (activeLine === null) return;
    const line = lines.find((l) => l.key === activeLine);
    const code = line?.priceCode || priceCode;
    updateLine(activeLine, {
      partNumber: p.sku || p.name || '',
      description: p.description || p.name || '',
      boxQty: p.boxQty ?? '',
      // Price from the line's Price Code; blank if no code or no product price for it
      priceCode: code || '',
      codePrices: p.codePrices || null,
      price: priceForCode(p, code),
      cost: num(Number(p.cost)),
    });
    setActiveLine(null);
  };

  const orderTotal = lines.reduce((s, l) => s + lineTotal(l), 0);
  const totalCost = lines.reduce((s, l) => s + lineCost(l), 0);
  const marginAmt = orderTotal - totalCost;
  const marginPct = orderTotal ? (marginAmt / orderTotal) * 100 : 0;

  const companyAddress = (c: any) =>
    c ? [c.street1, c.street2].map((v: any) => (v || '').trim()).filter(Boolean).join('\n') : '';
  const isBlind = blindShipTo.trim() !== '';

  // Picking a customer clears the chosen contact (pick one of theirs) and
  // refills Ship To Address from Street Address / Street Address 2, unless a
  // blind ship address is in use. Ship To stays editable.
  // Lines move to the new customer's price code; lines with a picked product
  // get their Price refilled from it (blank if no code or no product price).
  const pickCompany = (c: any) => {
    setCompany(c);
    setEmail('');
    if (!isBlind) setShipTo(companyAddress(c));
    const code = normalizePriceCode(c?.priceCode);
    setLines((prev) =>
      prev.map((l) => ({
        ...l,
        priceCode: code || '',
        price: l.codePrices ? priceForCode(l, code) : l.price,
      })),
    );
  };

  // Line Price Code dropdown: refill that line's Price from the picked product
  const changeLineCode = (l: Line, code: string) =>
    updateLine(l.key, {
      priceCode: code || '',
      price: l.codePrices ? priceForCode(l, code || null) : l.price,
    });

  // A blind ship address replaces Ship To Address; clearing it brings the
  // company address back.
  const changeBlindShipTo = (v: string) => {
    const nowBlind = (v || '').trim() !== '';
    if (nowBlind && !isBlind) setShipTo('');
    if (!nowBlind && isBlind) setShipTo(companyAddress(company));
    setBlindShipTo(v);
  };

  const resetForm = () => {
    setCompany(null);
    setEmail('');
    setPoNumber('');
    setBranch('');
    setTaxNumber('');
    setShipDate(null);
    setSalesPerson('');
    setTerms('');
    setTermsOther('');
    setShipTo('');
    setBlindShipTo('');
    setInstructions('');
    setLines([blankLine()]);
    setActiveLine(null);
  };

  const submit = async () => {
    const filledLines = lines.filter((l) => l.partNumber.trim() || l.description.trim());
    const missing: string[] = [];
    if (!company) missing.push('Customer ID/Name');
    if (!email.trim()) missing.push('Customer Email');
    if (!branch) missing.push('Order Branch');
    if (!salesPerson) missing.push('Sales Person');
    if (filledLines.length === 0) missing.push('At least one line item');
    if (missing.length) {
      setMessage({ variant: 'warning', title: 'Fill in the required fields', text: missing.join(', ') });
      return;
    }

    setMessage(null);
    setSubmitting(true);
    try {
      const res: any = await hubspot.serverless(FN, {
        parameters: {
          action: 'submitOrder',
          formId: FORM_ID,
          companyId: company.id,
          customerName: company.name || '',
          customerNumber: company.code || '',
          email: email.trim(),
          poNumber: poNumber.trim(),
          branch,
          taxNumber: taxNumber.trim(),
          shipDate: formatDate(shipDate),
          salesPerson,
          terms: terms === OTHER ? termsOther.trim() : terms,
          shipTo: isBlind ? '' : shipTo.trim(),
          blindShipTo: blindShipTo.trim(),
          instructions: instructions.trim(),
          lines: filledLines.map((l) => ({
            partNumber: l.partNumber.trim(),
            description: l.description.trim(),
            qty: num(l.qty),
            price: typeof l.price === 'number' && !isNaN(l.price) ? l.price : null,
            cost: num(l.cost),
            discount: num(l.discount),
            color: l.color.trim(),
            notes: l.notes.trim(),
            total: lineTotal(l),
          })),
          orderTotal,
          totalCost,
          marginAmt,
          marginPct,
        },
      });
      if (res.body.success) {
        setMessage({ variant: 'success', title: 'Order request submitted', ticketId: res.body.ticketId });
        resetForm();
      } else {
        setMessage({ variant: 'danger', title: 'Order request not submitted', text: res.body.error });
      }
    } catch (err: any) {
      setMessage({ variant: 'danger', title: 'Order request not submitted', text: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <PageTitle>{FORM_TITLE}</PageTitle>

      <Flex direction="column" gap="md">
        <Text variant="microcopy">Form {FORM_ID}</Text>

        {message && (
          <Alert title={message.title} variant={message.variant}>
            {message.text}
            {message.ticketId && portalId && (
              <Link href={`https://app.hubspot.com/contacts/${portalId}/record/0-5/${message.ticketId}`}>
                Open the ticket
              </Link>
            )}
          </Alert>
        )}

        {/* Customer ID/Name + Customer Number */}
        <Row>
          <CompanySearchField
            name="customer"
            label="Customer ID/Name"
            required
            placeholder="Search by company name, website, or OTR Customer Code"
            description={
              company
                ? priceCode
                  ? `Price Code: ${priceCode.toUpperCase()}`
                  : company.priceCode && String(company.priceCode).trim()
                    ? `Price Code: "${String(company.priceCode).trim()}" (not a valid code; prices left blank)`
                    : 'Price Code: none (prices left blank)'
                : undefined
            }
            selectedValue={company ? company.name || '' : null}
            onPick={pickCompany}
          />
          <CompanySearchField
            name="customerNumber"
            label="Customer Number"
            description="OTR Customer Code. Search here, or it fills in when you pick a customer."
            placeholder="Search by OTR Customer Code"
            selectedValue={company ? company.code || '' : null}
            onPick={pickCompany}
          />
        </Row>
        {company && (
          <Box>
            <Button variant="secondary" size="xs" onClick={() => setCompany(null)}>
              Change customer
            </Button>
          </Box>
        )}

        <Row>
          <ContactSearchField
            companyId={company ? company.id : null}
            email={email}
            onPick={(c: any) => setEmail(c.email)}
            onClear={() => setEmail('')}
          />
          <Input name="poNumber" label="Customer PO Number" value={poNumber} onChange={(v: string) => setPoNumber(v)} />
        </Row>

        <Row>
          <Select
            name="branch"
            label="Order Branch"
            required
            placeholder="Select a branch"
            options={BRANCHES}
            value={branch}
            onChange={(v: any) => setBranch(v)}
          />
          <Input name="taxNumber" label="Tax Number" value={taxNumber} onChange={(v: string) => setTaxNumber(v)} />
        </Row>

        <Row>
          <DateInput name="shipDate" label="Ship Date" format="short" value={shipDate} onChange={(v: any) => setShipDate(v)} />
          <Select
            name="salesPerson"
            label="Sales Person"
            required
            placeholder="Select a sales person"
            options={SALES_PEOPLE}
            value={salesPerson}
            onChange={(v: any) => setSalesPerson(v)}
          />
        </Row>

        <Row>
          <Flex direction="column" gap="xs">
            <Select
              name="terms"
              label="Shipping Terms"
              placeholder="Select terms"
              options={SHIPPING_TERMS}
              value={terms}
              onChange={(v: any) => setTerms(v)}
            />
            {terms === OTHER && (
              <Input name="termsOther" label="Other terms" value={termsOther} onChange={(v: string) => setTermsOther(v)} />
            )}
          </Flex>
          <Text> </Text>
        </Row>

        <Row>
          <TextArea
            name="shipTo"
            label="Ship To Address"
            rows={3}
            readOnly={isBlind}
            description={isBlind ? 'Not used: this order ships to the Blind Ship To Address.' : undefined}
            value={shipTo}
            onChange={(v: string) => setShipTo(v)}
          />
          <TextArea
            name="blindShipTo"
            label="Blind Ship To Address"
            rows={3}
            description="If filled in, the order is marked BLIND SHIP and only this address goes on the ticket."
            value={blindShipTo}
            onChange={changeBlindShipTo}
          />
        </Row>

        <Divider />

        {/* Line items */}
        <Heading>Line items</Heading>
        <Table bordered={true}>
          <TableHead>
            <TableRow>
              <TableHeader>Part Number</TableHeader>
              <TableHeader>Description</TableHeader>
              <TableHeader>Box Quantity</TableHeader>
              <TableHeader>Qty</TableHeader>
              <TableHeader>Price Code</TableHeader>
              <TableHeader>Price</TableHeader>
              <TableHeader>Cost</TableHeader>
              <TableHeader>Discount</TableHeader>
              <TableHeader>Color</TableHeader>
              <TableHeader>Line Notes</TableHeader>
              <TableHeader>Line Total</TableHeader>
              <TableHeader> </TableHeader>
            </TableRow>
          </TableHead>
          <TableBody>
            {lines.map((l) => (
              <TableRow key={l.key}>
                <TableCell>
                  <SearchInput
                    name={`part-${l.key}`}
                    label=""
                    placeholder="Search products"
                    value={l.partNumber}
                    onInput={(v: string) => {
                      updateLine(l.key, { partNumber: v, boxQty: '' });
                      setActiveLine(l.key);
                    }}
                    onChange={(v: string) => updateLine(l.key, { partNumber: v, boxQty: '' })}
                  />
                </TableCell>
                <TableCell>
                  <Input name={`desc-${l.key}`} label="" value={l.description} onChange={(v: string) => updateLine(l.key, { description: v })} />
                </TableCell>
                {/* Box Quantity: read-only, from the product's sp_alternate_uom */}
                <TableCell>{l.boxQty}</TableCell>
                <TableCell>
                  <NumberInput name={`qty-${l.key}`} label="" min={0} value={l.qty} onChange={(v: number) => updateLine(l.key, { qty: v })} />
                </TableCell>
                <TableCell>
                  <Select
                    name={`pricecode-${l.key}`}
                    label=""
                    placeholder="—"
                    options={PRICE_CODE_OPTIONS}
                    value={l.priceCode}
                    onChange={(v: any) => changeLineCode(l, v)}
                  />
                </TableCell>
                <TableCell>
                  <CurrencyInput name={`price-${l.key}`} label="" currency="USD" min={0} value={l.price} onChange={(v: number) => updateLine(l.key, { price: v })} />
                </TableCell>
                <TableCell>
                  <CurrencyInput name={`cost-${l.key}`} label="" currency="USD" min={0} value={l.cost} onChange={(v: number) => updateLine(l.key, { cost: v })} />
                </TableCell>
                <TableCell>
                  <CurrencyInput
                    name={`discount-${l.key}`}
                    label=""
                    currency="USD"
                    min={0}
                    value={l.discount}
                    onChange={(v: number) => updateLine(l.key, { discount: v })}
                  />
                </TableCell>
                <TableCell>
                  <Input name={`color-${l.key}`} label="" value={l.color} onChange={(v: string) => updateLine(l.key, { color: v })} />
                </TableCell>
                <TableCell>
                  <Input name={`notes-${l.key}`} label="" value={l.notes} onChange={(v: string) => updateLine(l.key, { notes: v })} />
                </TableCell>
                <TableCell>{money(lineTotal(l))}</TableCell>
                <TableCell>
                  <Button size="xs" variant="secondary" onClick={() => removeLine(l.key)}>
                    Remove
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>

        {/* Product matches for the line being typed in */}
        {activeLine !== null && activePart.trim().length >= 2 && (
          <Flex direction="column" gap="xs">
            <Text format={{ fontWeight: 'demibold' }}>
              Product matches for line {lines.findIndex((l) => l.key === activeLine) + 1}
            </Text>
            {productSearch.loading && <LoadingSpinner size="xs" label="Searching products" />}
            {productSearch.error && <Text variant="microcopy">Search failed: {productSearch.error}</Text>}
            {!productSearch.loading && !productSearch.error && productSearch.results.length === 0 && (
              <Text variant="microcopy">No matching products. You can keep the part number as typed.</Text>
            )}
            {productSearch.results.length > 0 && (
              <Table bordered={true}>
                <TableHead>
                  <TableRow>
                    <TableHeader>SKU</TableHeader>
                    <TableHeader>Name</TableHeader>
                    <TableHeader>{priceCode ? `Price (code ${priceCode.toUpperCase()})` : 'Price (no price code)'}</TableHeader>
                    <TableHeader>Cost</TableHeader>
                    <TableHeader> </TableHeader>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {productSearch.results.map((p: any) => (
                    <TableRow key={p.id}>
                      <TableCell>{p.sku || '—'}</TableCell>
                      <TableCell>{p.name || '—'}</TableCell>
                      <TableCell>{priceForCode(p, priceCode) !== undefined ? money(priceForCode(p, priceCode) as number) : '—'}</TableCell>
                      <TableCell>{p.cost ? money(Number(p.cost)) : '—'}</TableCell>
                      <TableCell>
                        <Button size="xs" onClick={() => pickProduct(p)}>
                          Use
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <Box>
              <Button size="xs" variant="secondary" onClick={() => setActiveLine(null)}>
                Close matches
              </Button>
            </Box>
          </Flex>
        )}

        <Box>
          <Button variant="secondary" onClick={() => setLines((prev) => [...prev, blankLine(priceCode)])}>
            Add line
          </Button>
        </Box>

        <Statistics>
          <StatisticsItem label="Order Total" number={money(orderTotal)} />
          <StatisticsItem label="Total Cost" number={money(totalCost)} />
          <StatisticsItem label="Margin" number={money(marginAmt)} />
          <StatisticsItem label="Margin %" number={`${marginPct.toFixed(1)}%`} />
        </Statistics>

        <Divider />

        <TextArea
          name="instructions"
          label="Special Instructions"
          rows={4}
          value={instructions}
          onChange={(v: string) => setInstructions(v)}
        />

        <Flex direction="row" gap="sm">
          <Button variant="primary" onClick={submit} disabled={submitting}>
            {submitting ? 'Submitting…' : 'Submit order request'}
          </Button>
        </Flex>

        <Divider />
        <Text variant="microcopy">{FORM_FOOTER}</Text>
      </Flex>
    </>
  );
};
