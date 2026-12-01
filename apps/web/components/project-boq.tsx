"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, Plus, Pencil, CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@pmt/ui";
import { Decimal } from "@pmt/shared";

type Api = (path: string, method?: string, body?: any) => Promise<any>;
type Material = {
  id: string;
  sku: string;
  name: string;
  category: string;
  description: string;
  uom: string;
  precision: number;
  standardRate: string;
  taxRate: string;
  active: boolean;
};
type Item = {
  id: string;
  material: Material;
  ordered: string;
  supplyRate: string;
  installationRate: string;
  taxRate: string;
  version: number;
  itemType?: string;
  itemCode?: string;
  description?: string;
  hsnSac?: string;
  location?: string;
  notes?: string;
};
type Order = {
  id: string;
  number: string;
  version: number;
  approvedAt: string | null;
  items: Item[];
};
type Project = {
  id: string;
  name: string;
  status: string;
  workOrders: Order[];
};
const types: Record<string, string> = {
  PRODUCT: "Product",
  SERVICE: "Service",
  PRODUCT_SERVICE: "Product + installation",
};
function amounts(item: {
  ordered: string;
  supplyRate: string;
  installationRate: string;
  taxRate: string;
}) {
  const subtotal = new Decimal(item.ordered || 0)
    .mul(new Decimal(item.supplyRate || 0).plus(item.installationRate || 0))
    .toDecimalPlaces(2);
  const tax = subtotal
    .mul(item.taxRate || 0)
    .div(100)
    .toDecimalPlaces(2);
  return { subtotal, tax, total: subtotal.plus(tax) };
}

export default function ProjectBoq({
  project,
  api,
  canManage,
  canApprove,
  currency,
  onRefresh,
  importAction,
}: {
  project: Project;
  api: Api;
  canManage: boolean;
  canApprove: boolean;
  currency: string;
  onRefresh: () => Promise<void>;
  importAction?: React.ReactNode;
}) {
  const [orderFilter, setOrderFilter] = useState("");
  const [search, setSearch] = useState("");
  const [editor, setEditor] = useState<{
    item?: Item;
    orderId: string;
    key: number;
  } | null>(null);
  const [newOrder, setNewOrder] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const locked = ["CLOSED", "CANCELLED"].includes(project.status);
  const money = (v: Decimal.Value) =>
    new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(Number(v));
  const orders = project.workOrders.filter(
    (o) => !orderFilter || o.id === orderFilter,
  );
  const allRows = orders.flatMap((order) =>
    order.items.map((item) => ({ item, order })),
  );
  const rows = allRows.filter(({ item, order }) =>
    [
      item.material.name,
      item.material.sku,
      item.itemCode,
      item.description,
      order.number,
      item.location,
    ].some((v) => v?.toLowerCase().includes(search.toLowerCase())),
  );
  const totals = allRows.reduce(
    (acc, { item }) => {
      const a = amounts(item);
      return {
        subtotal: acc.subtotal.plus(a.subtotal),
        tax: acc.tax.plus(a.tax),
        total: acc.total.plus(a.total),
      };
    },
    { subtotal: new Decimal(0), tax: new Decimal(0), total: new Decimal(0) },
  );
  async function createOrder(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      const order = await api(`projects/${project.id}/work-orders`, "POST", {
        number: values.get("number"),
      });
      await onRefresh();
      setNewOrder(false);
      setOrderFilter(order.id);
      setEditor({ orderId: order.id, key: Date.now() });
      setMessage("Work order created. Add its billable items below.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function approve(order: Order) {
    setBusy(true);
    setError("");
    try {
      await api(
        `projects/${project.id}/work-orders/${order.id}/approve`,
        "POST",
        { version: order.version },
      );
      await onRefresh();
      setMessage(
        `Work order ${order.number} approved for operations and billing.`,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (editor)
    return (
      <BoqForm
        key={editor.key}
        project={project}
        initialOrderId={editor.orderId}
        item={editor.item}
        api={api}
        money={money}
        onCancel={() => setEditor(null)}
        onSaved={async (orderId, another) => {
          await onRefresh();
          setMessage(
            "BOQ item saved. The work order requires approval before operations and billing.",
          );
          setEditor(another ? { orderId, key: Date.now() } : null);
        }}
      />
    );
  return (
    <div className="boq-page">
      <div className="section-heading">
        <div>
          <h2>Bill of quantities</h2>
          <p className="muted">
            Manage billable products and services against each client order.
          </p>
        </div>
        <div className="heading-actions">
          {importAction}
          {canManage && !locked && (
            <>
              <Button
                variant="outline"
                onClick={() => {
                  setNewOrder(true);
                  setError("");
                }}
              >
                New work order
              </Button>
              <Button
                disabled={!project.workOrders.length}
                onClick={() => {
                  setMessage("");
                  setEditor({
                    orderId: orderFilter || project.workOrders[0]?.id || "",
                    key: Date.now(),
                  });
                }}
              >
                <Plus size={14} />
                Add BOQ item
              </Button>
            </>
          )}
        </div>
      </div>
      {error && (
        <div role="alert" className="error-banner">
          {error}
        </div>
      )}
      {message && (
        <p role="status" className="boq-notice">
          {message}
        </p>
      )}
      {locked && (
        <p className="boq-notice">
          This historical project is locked for changes.
        </p>
      )}
      {newOrder && (
        <form className="card" onSubmit={createOrder}>
          <h3>Create a work order</h3>
          <p>Use the number from the client purchase order or work order.</p>
          <label>
            Order / PO number *
            <input name="number" required maxLength={200} autoFocus />
          </label>
          <div className="heading-actions">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setNewOrder(false)}
            >
              Cancel
            </Button>
            <Button disabled={busy}>
              {busy ? "Creating…" : "Create & add items"}
            </Button>
          </div>
        </form>
      )}
      <div className="boq-summary" aria-label="BOQ totals">
        <div className="card">
          <small>BOQ items</small>
          <strong>{allRows.length}</strong>
        </div>
        <div className="card">
          <small>Order value before tax</small>
          <strong>{money(totals.subtotal)}</strong>
        </div>
        <div className="card">
          <small>Tax</small>
          <strong>{money(totals.tax)}</strong>
        </div>
        <div className="card">
          <small>Total billable value</small>
          <strong>{money(totals.total)}</strong>
        </div>
      </div>
      <div className="boq-filters">
        <label>
          Work order
          <select
            value={orderFilter}
            onChange={(e) => setOrderFilter(e.target.value)}
          >
            <option value="">All work orders</option>
            {project.workOrders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.number}
              </option>
            ))}
          </select>
        </label>
        <label>
          Search BOQ items
          <input
            type="search"
            placeholder="Item, SKU, description or location"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
      </div>
      {orders.map((order) => (
        <div className="boq-order" key={order.id}>
          <div>
            <b>{order.number}</b>{" "}
            <span className="badge">
              {order.approvedAt ? "Approved" : "Awaiting approval"}
            </span>
            <small className="muted">
              {" "}
              Revision {order.version} · {order.items.length} items
            </small>
          </div>
          {canApprove && !locked && !order.approvedAt && (
            <Button
              variant="outline"
              disabled={busy || !order.items.length}
              onClick={() => void approve(order)}
            >
              <CheckCircle2 size={14} />
              Approve order
            </Button>
          )}
        </div>
      ))}
      <div className="boq-table-wrap">
        <table className="boq-table">
          <thead>
            <tr>
              <th>Item / description</th>
              <th>Order</th>
              <th>Type</th>
              <th>Quantity</th>
              <th>Unit</th>
              <th>Supply rate</th>
              <th>Service / install rate</th>
              <th>Tax %</th>
              <th>Total incl. tax</th>
              {canManage && !locked && <th>Action</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ item, order }) => (
              <tr key={item.id}>
                <td>
                  <b>{item.material.name}</b>
                  <small>
                    {item.itemCode || item.material.sku}
                    {item.hsnSac ? ` · HSN/SAC ${item.hsnSac}` : ""}
                  </small>
                  <small>{item.description || item.material.description}</small>
                  {item.location && <small>{item.location}</small>}
                </td>
                <td>{order.number}</td>
                <td>{types[item.itemType || "PRODUCT_SERVICE"]}</td>
                <td>{item.ordered}</td>
                <td>{item.material.uom}</td>
                <td>{money(item.supplyRate)}</td>
                <td>{money(item.installationRate)}</td>
                <td>{item.taxRate}%</td>
                <td>
                  <b>{money(amounts(item).total)}</b>
                </td>
                {canManage && !locked && (
                  <td>
                    <Button
                      variant="ghost"
                      aria-label={`Edit ${item.material.name}`}
                      onClick={() => {
                        setMessage("");
                        setEditor({ item, orderId: order.id, key: Date.now() });
                      }}
                    >
                      <Pencil size={14} />
                      Edit
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && (
        <div className="card boq-empty">
          <h3>
            {search ? "No matching BOQ items" : "Add the scope of your order"}
          </h3>
          <p>
            {search
              ? "Try another item name, SKU or description."
              : project.workOrders.length
                ? "Add each product and service with its ordered quantity, agreed rate and tax."
                : "Create a work order using the client’s order number, then add its products and services."}
          </p>
        </div>
      )}
    </div>
  );
}

function BoqForm({
  project,
  initialOrderId,
  item,
  api,
  money,
  onCancel,
  onSaved,
}: {
  project: Project;
  initialOrderId: string;
  item?: Item;
  api: Api;
  money: (v: Decimal.Value) => string;
  onCancel: () => void;
  onSaved: (orderId: string, another: boolean) => Promise<void>;
}) {
  const [orderId, setOrderId] = useState(initialOrderId);
  const [catalog, setCatalog] = useState<Material[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const [mode, setMode] = useState(item ? "catalog" : "new");
  const [materialId, setMaterialId] = useState(item?.material.id || "");
  const [itemType, setItemType] = useState(item?.itemType || "PRODUCT_SERVICE");
  const [description, setDescription] = useState(
    item?.description || item?.material.description || "",
  );
  const [qty, setQty] = useState(item?.ordered || "1");
  const [supply, setSupply] = useState(item?.supplyRate || "0");
  const [service, setService] = useState(item?.installationRate || "0");
  const [tax, setTax] = useState(item?.taxRate || "18");
  const [precision, setPrecision] = useState(item?.material.precision ?? 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api("materials")
      .then((rows) => {
        if (active) setCatalog(rows.filter((m: Material) => m.active));
      })
      .catch((e) => {
        if (active) setCatalogError(e.message);
      })
      .finally(() => {
        if (active) setCatalogLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api]);
  const order = project.workOrders.find((o) => o.id === orderId);
  const selected = item?.material || catalog.find((m) => m.id === materialId);
  let preview = {
    subtotal: new Decimal(0),
    tax: new Decimal(0),
    total: new Decimal(0),
  };
  try {
    preview = amounts({
      ordered: qty,
      supplyRate: supply,
      installationRate: service,
      taxRate: tax,
    });
  } catch {
    /* Incomplete numeric input. */
  }
  function selectMaterial(id: string) {
    setMaterialId(id);
    const m = catalog.find((m) => m.id === id);
    if (m) {
      setSupply(itemType === "SERVICE" ? "0" : m.standardRate);
      if (itemType === "SERVICE") setService(m.standardRate);
      setTax(m.taxRate);
      setDescription(m.description);
    }
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    const another =
      (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
      "another";
    setBusy(true);
    setError("");
    try {
      if (!order) throw new Error("Select a work order.");
      const payload = {
        ordered: qty,
        supplyRate: supply,
        installationRate: service,
        taxRate: tax,
        itemType,
        itemCode: values.itemCode,
        description,
        hsnSac: values.hsnSac,
        location: values.location,
        notes: values.notes,
        reason: values.reason,
        orderVersion: order.version,
        ...(item
          ? { version: item.version }
          : mode === "catalog"
            ? { materialId }
            : {
                material: {
                  sku: values.sku,
                  name: values.name,
                  category: values.category,
                  uom: values.uom,
                  precision,
                },
              }),
      };
      await api(
        `projects/${project.id}/work-orders/${orderId}/items${item ? `/${item.id}` : ""}`,
        item ? "PATCH" : "POST",
        payload,
      );
      await onSaved(orderId, another);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="boq-editor" onSubmit={save}>
      <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
        <ArrowLeft size={14} />
        Back to BOQ
      </Button>
      <div className="section-heading">
        <div>
          <h2>{item ? "Update BOQ item" : "Add BOQ item"}</h2>
          <p className="muted">
            {project.name} · Enter the scope and commercial terms from the
            client order.
          </p>
        </div>
      </div>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      <fieldset disabled={busy} className="boq-fields">
        <div className="boq-editor-layout">
          <div className="boq-sections">
            <section className="card">
              <h3>1. Order & item details</h3>
              <div className="form-grid">
                <label>
                  Work order *
                  <select
                    required
                    value={orderId}
                    disabled={!!item}
                    onChange={(e) => setOrderId(e.target.value)}
                  >
                    {project.workOrders.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.number}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Item type *
                  <select
                    value={itemType}
                    onChange={(e) => {
                      setItemType(e.target.value);
                      if (e.target.value === "SERVICE") setSupply("0");
                      if (e.target.value === "PRODUCT") setService("0");
                    }}
                  >
                    <option value="PRODUCT_SERVICE">
                      Product + installation
                    </option>
                    <option value="PRODUCT">Product</option>
                    <option value="SERVICE">Service</option>
                  </select>
                </label>
              </div>
              {!item && (
                <label>
                  Item source
                  <select
                    value={mode}
                    onChange={(e) => setMode(e.target.value)}
                  >
                    <option value="new">New product or service</option>
                    <option value="catalog">Select from catalog</option>
                  </select>
                </label>
              )}
              {mode === "catalog" ? (
                <>
                  <label>
                    Product / service *
                    {item ? (
                      <input
                        value={`${item.material.sku} — ${item.material.name}`}
                        readOnly
                      />
                    ) : (
                      <select
                        required
                        value={materialId}
                        disabled={catalogLoading}
                        onChange={(e) => selectMaterial(e.target.value)}
                      >
                        <option value="">
                          {catalogLoading
                            ? "Loading catalog…"
                            : "Select an item"}
                        </option>
                        {catalog
                          .filter(
                            (m) =>
                              !order?.items.some((i) => i.material.id === m.id),
                          )
                          .map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.sku} — {m.name}
                            </option>
                          ))}
                      </select>
                    )}
                  </label>
                  {catalogError && (
                    <p role="alert">
                      Catalog could not be loaded: {catalogError}. You can enter
                      a new item.
                    </p>
                  )}
                  <div className="form-grid">
                    <label>
                      Unit of measure
                      <input value={selected?.uom || ""} readOnly />
                    </label>
                    <label>
                      Category
                      <input value={selected?.category || ""} readOnly />
                    </label>
                  </div>
                </>
              ) : (
                <>
                  <div className="form-grid">
                    <label>
                      Product / service name *
                      <input
                        name="name"
                        required
                        maxLength={200}
                        placeholder="e.g. Fire alarm panel or commissioning"
                      />
                    </label>
                    <label>
                      SKU / catalog code *
                      <input
                        name="sku"
                        required
                        maxLength={200}
                        placeholder="e.g. FA-PANEL-01"
                      />
                    </label>
                    <label>
                      Category *
                      <input
                        name="category"
                        required
                        defaultValue="General"
                        maxLength={200}
                        list="boq-categories"
                      />
                      <datalist id="boq-categories">
                        <option>Electrical</option>
                        <option>Mechanical</option>
                        <option>Civil</option>
                        <option>Plumbing</option>
                        <option>Labour</option>
                        <option>Professional services</option>
                      </datalist>
                    </label>
                    <label>
                      Unit of measure *
                      <input
                        name="uom"
                        required
                        maxLength={200}
                        defaultValue="Nos"
                        list="boq-units"
                      />
                      <datalist id="boq-units">
                        {[
                          "Nos",
                          "Set",
                          "Lot",
                          "m",
                          "m²",
                          "m³",
                          "kg",
                          "Hour",
                          "Day",
                          "Job",
                        ].map((u) => (
                          <option key={u}>{u}</option>
                        ))}
                      </datalist>
                    </label>
                    <label>
                      Quantity decimal places
                      <select
                        value={precision}
                        onChange={(e) => setPrecision(Number(e.target.value))}
                      >
                        {[0, 1, 2, 3, 4].map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </select>
                      <small>Use decimals for measured work or time.</small>
                    </label>
                  </div>
                </>
              )}
              <div className="form-grid">
                <label>
                  BOQ / client line reference
                  <input
                    name="itemCode"
                    defaultValue={item?.itemCode || ""}
                    maxLength={100}
                    placeholder="e.g. Schedule A / 1.01"
                  />
                </label>
                <label>
                  HSN / SAC code
                  <input
                    name="hsnSac"
                    defaultValue={item?.hsnSac || ""}
                    maxLength={20}
                  />
                </label>
              </div>
              <label>
                Description & specification
                <textarea
                  required
                  maxLength={4000}
                  rows={4}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Scope, make, model, technical specification and inclusions as per order"
                />
              </label>
              <label>
                Location / work package
                <input
                  name="location"
                  defaultValue={item?.location || ""}
                  maxLength={200}
                  placeholder="e.g. Tower A / Ground floor / Electrical"
                />
              </label>
            </section>
            <section className="card">
              <h3>2. Quantity, rates & tax</h3>
              <div className="form-grid">
                <label>
                  Ordered quantity *
                  <input
                    type="number"
                    required
                    min={Math.pow(
                      10,
                      -(mode === "catalog"
                        ? selected?.precision || 0
                        : precision),
                    )}
                    max="99999999999999"
                    step={Math.pow(
                      10,
                      -(mode === "catalog"
                        ? selected?.precision || 0
                        : precision),
                    )}
                    value={qty}
                    onChange={(e) => setQty(e.target.value)}
                  />
                </label>
                <label>
                  Supply rate per unit *
                  <input
                    type="number"
                    required
                    min="0"
                    max="99999999999999"
                    step="0.01"
                    value={supply}
                    readOnly={itemType === "SERVICE"}
                    onChange={(e) => setSupply(e.target.value)}
                  />
                </label>
                <label>
                  Service / installation rate per unit *
                  <input
                    type="number"
                    required
                    min="0"
                    max="99999999999999"
                    step="0.01"
                    value={service}
                    readOnly={itemType === "PRODUCT"}
                    onChange={(e) => setService(e.target.value)}
                  />
                </label>
                <label>
                  Tax / GST (%) *
                  <input
                    type="number"
                    required
                    min="0"
                    max="100"
                    step="0.01"
                    value={tax}
                    onChange={(e) => setTax(e.target.value)}
                  />
                </label>
              </div>
              <p className="muted">
                Rates are exclusive of tax. Services use the service /
                installation rate and become billable through approved progress
                in Installation.
              </p>
            </section>
            <section className="card">
              <h3>3. Notes & revision record</h3>
              <label>
                Billing notes / exclusions
                <textarea
                  name="notes"
                  rows={3}
                  maxLength={4000}
                  defaultValue={item?.notes || ""}
                  placeholder="Billing milestones, exclusions or order-specific instructions"
                />
              </label>
              <label>
                Reason for {item ? "update" : "addition"} *
                <textarea
                  name="reason"
                  required
                  minLength={3}
                  maxLength={1000}
                  rows={2}
                  placeholder="e.g. Initial scope per client PO, or approved change order reference"
                />
              </label>
              <p className="muted">
                Changes are recorded in work order revisions. Existing invoice
                amounts are retained. Quantity reductions and type changes are
                blocked once activity is recorded.
              </p>
            </section>
          </div>
          <aside className="card boq-cost-preview">
            <h3>Item value</h3>
            <p>Based on ordered quantity × agreed unit rates</p>
            <dl>
              <div>
                <dt>Before tax</dt>
                <dd>{money(preview.subtotal)}</dd>
              </div>
              <div>
                <dt>Tax</dt>
                <dd>{money(preview.tax)}</dd>
              </div>
              <div className="boq-total">
                <dt>Total incl. tax</dt>
                <dd>{money(preview.total)}</dd>
              </div>
            </dl>
            <p className="boq-notice">
              {order?.approvedAt
                ? "Saving creates a controlled variation and returns this order for approval. Operations and billing pause until it is approved again."
                : "Approve the work order after entering all BOQ items to enable operations and billing."}
            </p>
          </aside>
        </div>
        <div className="form-actions">
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          {!item && (
            <Button type="submit" value="another" variant="outline">
              Save & add another
            </Button>
          )}
          <Button type="submit">
            {busy && <Loader2 size={14} className="spin" />}
            {busy ? "Saving…" : item ? "Update BOQ item" : "Save BOQ item"}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
