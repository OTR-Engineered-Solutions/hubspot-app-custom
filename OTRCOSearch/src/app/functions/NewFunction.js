const axios = require('axios');

const api = axios.create({
  baseURL: 'https://api.hubapi.com',
  headers: {
    Authorization: `Bearer ${process.env.PRIVATE_APP_ACCESS_TOKEN}`,
    'Content-Type': 'application/json',
  },
});

// Ticket pipeline and starting stage. "0" and "1" are HubSpot's default
// Support Pipeline and its "New" stage. Change these if your current form
// puts tickets somewhere else.
const TICKET_PIPELINE = '0';
const TICKET_STAGE = '1';

// Company "Price Code" (values like "a", "d", "n") and the product price
// property for each code. Internal names confirmed in otr-wheel (21790164).
const COMPANY_PRICE_CODE_PROP = 'pricecode';
const PRICE_CODES = ['a', 'b', 'c', 'd', 'n', 'o', 'z'];
const productPriceProp = (code) => `price_code_${code}_price`;

exports.main = async (context) => {
  const params = context.parameters || {};

  try {
    if (params.action === 'search') return await searchCompanies(params.term);
    if (params.action === 'categories') return await getCategories();
    if (params.action === 'submit') return await createTicket(params);
    if (params.action === 'searchProducts') return await searchProducts(params.term);
    if (params.action === 'searchContacts') return await searchContacts(params.term, params.companyId);
    if (params.action === 'submitOrder') return await createOrderTicket(params);
    return fail(400, 'Unknown action.');
  } catch (error) {
    const status = error.response?.status || 500;
    const message = error.response?.data?.message || error.message || 'Unknown error';
    console.error('Request failed:', status, message);
    return fail(status, message);
  }
};

// Search companies by name, domain, or OTR Customer Code (internal name: arcustomercode)
async function searchCompanies(term) {
  if (!term || term.length < 2) return fail(400, 'Search term is required.');
  const wildcard = `*${term}*`;

  const { data } = await api.post('/crm/v3/objects/companies/search', {
    filterGroups: [
      { filters: [{ propertyName: 'name', operator: 'CONTAINS_TOKEN', value: wildcard }] },
      { filters: [{ propertyName: 'domain', operator: 'CONTAINS_TOKEN', value: wildcard }] },
      { filters: [{ propertyName: 'arcustomercode', operator: 'CONTAINS_TOKEN', value: wildcard }] },
    ],
    properties: ['name', 'domain', 'arcustomercode', 'address', 'address2', COMPANY_PRICE_CODE_PROP],
    sorts: [{ propertyName: 'name', direction: 'ASCENDING' }],
    limit: 20,
  });

  const results = data.results.map((r) => ({
    id: r.id,
    name: r.properties.name,
    domain: r.properties.domain,
    code: r.properties.arcustomercode,
    priceCode: r.properties[COMPANY_PRICE_CODE_PROP] || '', // raw "Price Code" value
    street1: r.properties.address, // "Street Address"
    street2: r.properties.address2, // "Street Address 2"
  }));
  return ok({ results });
}

// Load the Category dropdown options from the ticket property
async function getCategories() {
  const { data } = await api.get('/crm/v3/properties/tickets/hs_ticket_category');
  const options = (data.options || [])
    .filter((o) => !o.hidden)
    .map((o) => ({ label: o.label, value: o.value }));
  return ok({ options });
}

// Find or create the contact, create the ticket, and link everything
async function createTicket(p) {
  // 1. Find the customer contact by email, or create it
  let contactId;
  let isNewContact = false;
  const found = await api.post('/crm/v3/objects/contacts/search', {
    filterGroups: [{ filters: [{ propertyName: 'email', operator: 'EQ', value: p.email }] }],
    properties: ['email'],
    limit: 1,
  });
  if (found.data.results.length > 0) {
    contactId = found.data.results[0].id;
  } else {
    const created = await api.post('/crm/v3/objects/contacts', {
      properties: { email: p.email, firstname: p.firstName, lastname: p.lastName },
    });
    contactId = created.data.id;
    isNewContact = true;
  }

  // 2. Create the ticket
  const ticket = await api.post('/crm/v3/objects/tickets', {
    properties: {
      subject: p.ticketName,
      content: p.description,
      hs_ticket_category: p.category,
      purchase_order_number: p.orderNumber,
      order_branch: p.orderBranch,
      salesperson_email: p.salespersonEmail,
      hs_pipeline: TICKET_PIPELINE,
      hs_pipeline_stage: TICKET_STAGE,
    },
  });
  const ticketId = ticket.data.id;

  // 3. Link the ticket to the contact and company
  await api.put(`/crm/v4/objects/tickets/${ticketId}/associations/default/contacts/${contactId}`);
  if (p.companyId) {
    await api.put(`/crm/v4/objects/tickets/${ticketId}/associations/default/companies/${p.companyId}`);
    if (isNewContact) {
      await api.put(`/crm/v4/objects/contacts/${contactId}/associations/default/companies/${p.companyId}`);
    }
  }

  return ok({ ticketId });
}

// Search products by name, SKU, or description for the line-item Part Number
async function searchProducts(term) {
  if (!term || term.length < 2) return fail(400, 'Search term is required.');
  const wildcard = `*${term}*`;

  const { data } = await api.post('/crm/v3/objects/products/search', {
    filterGroups: [
      { filters: [{ propertyName: 'hs_sku', operator: 'CONTAINS_TOKEN', value: wildcard }] },
      { filters: [{ propertyName: 'name', operator: 'CONTAINS_TOKEN', value: wildcard }] },
      { filters: [{ propertyName: 'description', operator: 'CONTAINS_TOKEN', value: wildcard }] },
    ],
    properties: [
      'name', 'hs_sku', 'description', 'price', 'hs_cost_of_goods_sold', 'sp_alternate_uom',
      ...PRICE_CODES.map(productPriceProp),
    ],
    sorts: [{ propertyName: 'name', direction: 'ASCENDING' }],
    limit: 20,
  });

  const results = data.results.map((r) => ({
    id: r.id,
    name: r.properties.name,
    sku: r.properties.hs_sku,
    description: r.properties.description,
    price: r.properties.price,
    cost: r.properties.hs_cost_of_goods_sold,
    boxQty: r.properties.sp_alternate_uom, // Box Quantity
    // Price per price code, e.g. { a: "12.50", d: null, ... }
    codePrices: Object.fromEntries(PRICE_CODES.map((c) => [c, r.properties[productPriceProp(c)] ?? null])),
  }));
  return ok({ results });
}

// Contact type-ahead for Customer Email: contacts associated with the
// selected company come first, then other contacts matching name or email.
async function searchContacts(term, companyId) {
  if (!term || term.length < 2) return fail(400, 'Search term is required.');
  const t = term.trim();
  const props = ['firstname', 'lastname', 'email'];
  const toContact = (r, associated) => ({
    id: r.id,
    firstName: r.properties.firstname || '',
    lastName: r.properties.lastname || '',
    email: r.properties.email || '',
    associated,
  });

  // 1. Contacts associated with the selected company, filtered by the term
  let associated = [];
  if (companyId) {
    const assoc = await api.get(`/crm/v4/objects/companies/${companyId}/associations/contacts`, {
      params: { limit: 500 },
    });
    const ids = (assoc.data.results || []).map((a) => String(a.toObjectId));
    if (ids.length) {
      const words = t.toLowerCase().split(/\s+/);
      for (let i = 0; i < ids.length; i += 100) {
        const { data } = await api.post('/crm/v3/objects/contacts/batch/read', {
          properties: props,
          inputs: ids.slice(i, i + 100).map((id) => ({ id })),
        });
        associated.push(
          ...data.results
            .filter((r) => {
              const hay = [r.properties.firstname, r.properties.lastname, r.properties.email]
                .filter(Boolean).join(' ').toLowerCase();
              return words.every((w) => hay.includes(w));
            })
            .map((r) => toContact(r, true)),
        );
      }
      associated.sort((a, b) =>
        `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`),
      );
    }
  }

  // 2. Any other contact matching first name, last name, email, or "first last"
  const w = (v) => `*${v}*`;
  const filterGroups = [
    { filters: [{ propertyName: 'firstname', operator: 'CONTAINS_TOKEN', value: w(t) }] },
    { filters: [{ propertyName: 'lastname', operator: 'CONTAINS_TOKEN', value: w(t) }] },
    { filters: [{ propertyName: 'email', operator: 'CONTAINS_TOKEN', value: w(t) }] },
  ];
  const parts = t.split(/\s+/);
  if (parts.length > 1) {
    filterGroups.push({
      filters: [
        { propertyName: 'firstname', operator: 'CONTAINS_TOKEN', value: w(parts[0]) },
        { propertyName: 'lastname', operator: 'CONTAINS_TOKEN', value: w(parts.slice(1).join(' ')) },
      ],
    });
  }
  const { data } = await api.post('/crm/v3/objects/contacts/search', {
    filterGroups,
    properties: props,
    sorts: [{ propertyName: 'lastname', direction: 'ASCENDING' }],
    limit: 20,
  });
  const seen = new Set(associated.map((c) => c.id));
  const others = data.results.filter((r) => !seen.has(r.id)).map((r) => toContact(r, false));

  return ok({ results: [...associated.slice(0, 20), ...others] });
}

// Order Entry Request (OTR-6F-013): one ticket holding the full order,
// linked to the customer company and the contact for the customer email
async function createOrderTicket(p) {
  if (!p.companyId) return fail(400, 'Customer is required.');
  if (!p.email) return fail(400, 'Customer email is required.');
  const lines = Array.isArray(p.lines) ? p.lines : [];
  if (lines.length === 0) return fail(400, 'At least one line item is required.');

  // 1. Find the customer contact by email, or create it
  let contactId;
  let isNewContact = false;
  const found = await api.post('/crm/v3/objects/contacts/search', {
    filterGroups: [{ filters: [{ propertyName: 'email', operator: 'EQ', value: p.email }] }],
    properties: ['email'],
    limit: 1,
  });
  if (found.data.results.length > 0) {
    contactId = found.data.results[0].id;
  } else {
    const created = await api.post('/crm/v3/objects/contacts', { properties: { email: p.email } });
    contactId = created.data.id;
    isNewContact = true;
  }

  // 2. Create the ticket. A blind ship address replaces the regular one.
  const blindShipTo = (p.blindShipTo || '').trim();
  const order = { ...p, blindShipTo, shipTo: blindShipTo ? '' : (p.shipTo || '').trim() };
  const who = p.customerName || p.customerNumber || 'Customer';
  const subject =
    `${blindShipTo ? 'BLIND SHIP - ' : ''}Order Entry Request - ${who}` +
    `${p.poNumber ? ` - PO ${p.poNumber}` : ''}`;
  const ticket = await api.post('/crm/v3/objects/tickets', {
    properties: {
      subject,
      content: orderSummary(order, lines),
      purchase_order_number: p.poNumber || '',
      order_branch: p.branch || '',
      hs_pipeline: TICKET_PIPELINE,
      hs_pipeline_stage: TICKET_STAGE,
    },
  });
  const ticketId = ticket.data.id;

  // 3. Link the ticket to the contact and company
  await api.put(`/crm/v4/objects/tickets/${ticketId}/associations/default/contacts/${contactId}`);
  await api.put(`/crm/v4/objects/tickets/${ticketId}/associations/default/companies/${p.companyId}`);
  if (isNewContact) {
    await api.put(`/crm/v4/objects/contacts/${contactId}/associations/default/companies/${p.companyId}`);
  }

  return ok({ ticketId });
}

// Plain-text copy of the whole form for the ticket description
function orderSummary(p, lines) {
  const money = (n) => `$${Number(n || 0).toFixed(2)}`;
  const blind = !!p.blindShipTo;
  const out = [
    ...(blind ? ['*** BLIND SHIP ***', ''] : []),
    `ORDER ENTRY REQUEST AFT (${p.formId || 'OTR-6F-013'})`,
    '',
    `Customer ID/Name: ${p.customerName || ''}`,
    `Customer Number: ${p.customerNumber || ''}`,
    `Customer Email: ${p.email || ''}`,
    `Customer PO Number: ${p.poNumber || ''}`,
    `Order Branch: ${p.branch || ''}`,
    `Tax Number: ${p.taxNumber || ''}`,
    `Ship Date: ${p.shipDate || ''}`,
    `Sales Person: ${p.salesPerson || ''}`,
    `Shipping Terms: ${p.terms || ''}`,
    blind ? `Blind Ship To Address: ${p.blindShipTo}` : `Ship To Address: ${p.shipTo || ''}`,
    '',
    'LINE ITEMS',
  ];
  lines.forEach((l, i) => {
    const price = l.price === null || l.price === undefined ? '(no price)' : money(l.price);
    let detail = `   Qty ${l.qty} x ${price} - discount ${money(l.discount)} = ${money(l.total)}`;
    detail += ` | Cost ${money(l.cost)}`;
    if (l.color) detail += ` | Color: ${l.color}`;
    if (l.notes) detail += ` | Notes: ${l.notes}`;
    out.push(`${i + 1}. ${l.partNumber || '(no part #)'} - ${l.description || ''}`, detail);
  });
  out.push(
    '',
    `Order Total: ${money(p.orderTotal)}`,
    `Total Cost: ${money(p.totalCost)}`,
    `Margin: ${money(p.marginAmt)} (${Number(p.marginPct || 0).toFixed(1)}%)`,
    '',
    'SPECIAL INSTRUCTIONS',
    p.instructions || '(none)',
  );
  return out.join('\n');
}

function ok(body) {
  return { statusCode: 200, body: { success: true, ...body } };
}

function fail(statusCode, error) {
  return { statusCode, body: { success: false, error } };
}