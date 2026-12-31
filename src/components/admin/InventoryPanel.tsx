import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { zipSync } from "fflate";
import { jsPDF } from "jspdf";
import {
  Archive,
  Box,
  Check,
  ClipboardList,
  Download,
  History,
  LayoutDashboard,
  PackageSearch,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Code39, InventoryAssetSticker } from "@/components/admin/InventoryAssetSticker";
import { supabase } from "@/integrations/supabase/client";
import type { Tables, TablesInsert } from "@/integrations/supabase/types";
import {
  addPngResolutionMetadata,
  buildInventoryStickerSvg,
  INVENTORY_STICKER_HEIGHT_MM,
  INVENTORY_STICKER_WIDTH_MM,
  inventoryStickerFileName,
  type InventoryStickerItem,
} from "@/lib/inventory-sticker";
import { summarizeInventory } from "@/lib/inventory-summary";
import { printWithAnimation } from "@/lib/print-document";
import { formatKES } from "@/lib/site";
import { ModuleNavigation } from "@/components/admin/ModuleNavigation";

type InventoryCategory = Tables<"inventory_categories">;
type InventoryItem = Tables<"inventory_items">;
type InventoryRequisition = Tables<"inventory_requisitions">;
type InventoryMovement = Tables<"inventory_movements">;
type ItemPayload = TablesInsert<"inventory_items">;

const conditions = [
  ["new", "New"],
  ["good", "Good"],
  ["fair", "Fair"],
  ["poor", "Poor"],
  ["damaged", "Damaged"],
] as const;
const statuses = [
  ["in_use", "In use"],
  ["in_storage", "In storage"],
  ["maintenance", "Under maintenance"],
  ["retired", "Retired"],
  ["lost", "Lost"],
] as const;
const selectClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type ItemForm = {
  category_id: string;
  name: string;
  description: string;
  brand: string;
  model: string;
  item_condition: string;
  status: string;
  location: string;
  purchase_date: string;
  purchase_cost: string;
  warranty_expires_on: string;
};

type RequisitionForm = {
  requester_name: string;
  department: string;
  category_id: string;
  requested_item: string;
  requested_item_id: string;
  purpose: string;
  needed_by: string;
};

type HandoffForm = {
  counterparty_name: string;
  department: string;
  requisition_id: string;
  expected_return_on: string;
  condition: string;
  notes: string;
};

type Handoff = { item: InventoryItem; action: "issue" | "return" };

const emptyItemForm: ItemForm = {
  category_id: "",
  name: "",
  description: "",
  brand: "",
  model: "",
  item_condition: "good",
  status: "in_storage",
  location: "",
  purchase_date: "",
  purchase_cost: "",
  warranty_expires_on: "",
};

const emptyRequisitionForm: RequisitionForm = {
  requester_name: "",
  department: "",
  category_id: "",
  requested_item: "",
  requested_item_id: "",
  purpose: "",
  needed_by: "",
};

const emptyHandoffForm: HandoffForm = {
  counterparty_name: "",
  department: "",
  requisition_id: "",
  expected_return_on: "",
  condition: "good",
  notes: "",
};

function prettyDate(value: string | null) {
  if (!value) return "—";
  return new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString();
}

function itemPayload(form: ItemForm): ItemPayload {
  const purchaseCost = form.purchase_cost.trim();
  return {
    category_id: form.category_id,
    name: form.name.trim(),
    description: form.description.trim() || null,
    brand: form.brand.trim() || null,
    model: form.model.trim() || null,
    item_condition: form.item_condition,
    status: form.status,
    location: form.location.trim() || null,
    purchase_date: form.purchase_date || null,
    purchase_cost: purchaseCost ? Number(purchaseCost) : null,
    warranty_expires_on: form.warranty_expires_on || null,
  };
}

function triggerDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

async function loadStickerLogo() {
  const response = await fetch("/images/logo.png");
  if (!response.ok) throw new Error("The school logo could not be loaded.");
  const logo = await response.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("The school logo could not be prepared for export."));
    };
    reader.onerror = () => reject(new Error("The school logo could not be prepared for export."));
    reader.readAsDataURL(logo);
  });
}

async function renderStickerPng(item: InventoryStickerItem, logoDataUrl: string) {
  const svgBlob = new Blob([buildInventoryStickerSvg(item, logoDataUrl)], {
    type: "image/svg+xml;charset=utf-8",
  });
  const svgUrl = URL.createObjectURL(svgBlob);

  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("The sticker image could not be rendered."));
      image.src = svgUrl;
    });

    const canvas = document.createElement("canvas");
    canvas.width = 944;
    canvas.height = 590;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Your browser could not prepare the sticker image.");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    const png = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("The sticker PNG could not be created."));
      }, "image/png");
    });
    canvas.width = 0;
    canvas.height = 0;
    return new Blob([addPngResolutionMetadata(new Uint8Array(await png.arrayBuffer()), 300)], {
      type: "image/png",
    });
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

function blobToDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("The sticker image could not be prepared for PDF."));
    };
    reader.onerror = () => reject(new Error("The sticker image could not be prepared for PDF."));
    reader.readAsDataURL(blob);
  });
}

export function InventoryPanel() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [categoryName, setCategoryName] = useState("");
  const [categoryCode, setCategoryCode] = useState("");
  const [categoryDescription, setCategoryDescription] = useState("");
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [form, setForm] = useState<ItemForm>(emptyItemForm);
  const [requisitionForm, setRequisitionForm] = useState<RequisitionForm>(emptyRequisitionForm);
  const [reviewNote, setReviewNote] = useState("");
  const [handoff, setHandoff] = useState<Handoff | null>(null);
  const [handoffForm, setHandoffForm] = useState<HandoffForm>(emptyHandoffForm);
  const [stickerItem, setStickerItem] = useState<InventoryItem | null>(null);
  const [activeInventoryView, setActiveInventoryView] = useState("dashboard");
  const [downloadingStickers, setDownloadingStickers] = useState<"pdf" | "png" | null>(null);

  useEffect(() => {
    const clearSticker = () => setStickerItem(null);
    window.addEventListener("afterprint", clearSticker);
    return () => window.removeEventListener("afterprint", clearSticker);
  }, []);

  const categoryQuery = useQuery({
    queryKey: ["admin", "inventory", "categories"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("inventory_categories")
        .select("*")
        .order("name")
        .limit(500);
      if (error) throw error;
      return data;
    },
  });
  const itemQuery = useQuery({
    queryKey: ["admin", "inventory", "items"],
    queryFn: async () => {
      const allItems: InventoryItem[] = [];
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await supabase
          .from("inventory_items")
          .select("*")
          .order("created_at", { ascending: false })
          .range(offset, offset + 499);
        if (error) throw error;
        allItems.push(...data);
        if (data.length < 500) return allItems;
      }
    },
  });
  const requisitionQuery = useQuery({
    queryKey: ["admin", "inventory", "requisitions"],
    queryFn: async () => {
      const allRequisitions: InventoryRequisition[] = [];
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await supabase
          .from("inventory_requisitions")
          .select("*")
          .order("created_at", { ascending: false })
          .range(offset, offset + 499);
        if (error) throw error;
        allRequisitions.push(...data);
        if (data.length < 500) return allRequisitions;
      }
    },
  });
  const movementQuery = useQuery({
    queryKey: ["admin", "inventory", "movements"],
    queryFn: async () => {
      const allMovements: InventoryMovement[] = [];
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await supabase
          .from("inventory_movements")
          .select("*")
          .order("created_at", { ascending: false })
          .range(offset, offset + 499);
        if (error) throw error;
        allMovements.push(...data);
        if (data.length < 500) return allMovements;
      }
    },
  });

  const refreshInventory = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["admin", "inventory", "items"] }),
      queryClient.invalidateQueries({ queryKey: ["admin", "inventory", "categories"] }),
      queryClient.invalidateQueries({ queryKey: ["admin", "inventory", "requisitions"] }),
      queryClient.invalidateQueries({ queryKey: ["admin", "inventory", "movements"] }),
    ]);

  const categoryMutation = useMutation({
    mutationFn: async (category: { name: string; code: string; description: string | null }) => {
      const { error } = await supabase.from("inventory_categories").insert(category);
      if (error) throw error;
    },
    onSuccess: async () => {
      await refreshInventory();
      setCategoryName("");
      setCategoryCode("");
      setCategoryDescription("");
      toast.success("Inventory category created");
    },
    onError: (error: Error) =>
      toast.error("Could not save inventory category", { description: error.message }),
  });
  const categoryStatusMutation = useMutation({
    mutationFn: async ({ id, is_active }: { id: string; is_active: boolean }) => {
      const { error } = await supabase
        .from("inventory_categories")
        .update({ is_active })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: refreshInventory,
    onError: (error: Error) =>
      toast.error("Could not update category", { description: error.message }),
  });
  const itemMutation = useMutation({
    mutationFn: async ({ id, payload }: { id: string | null; payload: ItemPayload }) => {
      const result = id
        ? await supabase.from("inventory_items").update(payload).eq("id", id).select("*").single()
        : await supabase.from("inventory_items").insert(payload).select("*").single();
      if (result.error) throw result.error;
      return result.data;
    },
    onSuccess: async (item, variables) => {
      await refreshInventory();
      setEditingItem(null);
      setForm(emptyItemForm);
      toast.success(variables.id ? "Inventory item updated" : "Inventory item recorded", {
        description: `Serial ${item.serial_number} · Barcode ${item.barcode_value}`,
      });
    },
    onError: (error: Error) =>
      toast.error("Could not save inventory item", { description: error.message }),
  });
  const requisitionMutation = useMutation({
    mutationFn: async (
      request: TablesInsert<"inventory_requisitions">,
    ): Promise<InventoryRequisition> => {
      const { data, error } = await supabase
        .from("inventory_requisitions")
        .insert(request)
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: async () => {
      await refreshInventory();
      setRequisitionForm(emptyRequisitionForm);
      toast.success("Requisition submitted for review");
    },
    onError: (error: Error) =>
      toast.error("Could not submit requisition", { description: error.message }),
  });
  const reviewMutation = useMutation({
    mutationFn: async ({ id, decision }: { id: string; decision: "approved" | "rejected" }) => {
      const { error } = await supabase.rpc("review_inventory_requisition", {
        _requisition_id: id,
        _decision: decision,
        _review_note: reviewNote.trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: async (_, { decision }) => {
      await refreshInventory();
      toast.success(`Requisition ${decision}`);
    },
    onError: (error: Error) =>
      toast.error("Could not review requisition", { description: error.message }),
  });
  const issueMutation = useMutation({
    mutationFn: async ({ itemId, values }: { itemId: string; values: HandoffForm }) => {
      const { error } = await supabase.rpc("issue_inventory_item", {
        _item_id: itemId,
        _counterparty_name: values.counterparty_name.trim(),
        _department: values.department.trim(),
        _requisition_id: values.requisition_id || null,
        _expected_return_on: values.expected_return_on || null,
        _notes: values.notes.trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await refreshInventory();
      setHandoff(null);
      setHandoffForm(emptyHandoffForm);
      toast.success("Item issue recorded");
    },
    onError: (error: Error) => toast.error("Could not issue item", { description: error.message }),
  });
  const returnMutation = useMutation({
    mutationFn: async ({ itemId, values }: { itemId: string; values: HandoffForm }) => {
      const { error } = await supabase.rpc("return_inventory_item", {
        _item_id: itemId,
        _counterparty_name: values.counterparty_name.trim(),
        _condition: values.condition,
        _notes: values.notes.trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await refreshInventory();
      setHandoff(null);
      setHandoffForm(emptyHandoffForm);
      toast.success("Item return recorded");
    },
    onError: (error: Error) =>
      toast.error("Could not record item return", { description: error.message }),
  });

  const categories = categoryQuery.data ?? [];
  const items = itemQuery.data ?? [];
  const requisitions = requisitionQuery.data ?? [];
  const movements = movementQuery.data ?? [];
  const categoriesById = new Map(categories.map((category) => [category.id, category]));
  const itemsById = new Map(items.map((item) => [item.id, item]));
  const inventorySummary = summarizeInventory(items, categories);
  const query = search.trim().toLowerCase();
  const filteredItems = items.filter((item) => {
    const category = categoriesById.get(item.category_id);
    const searchable = [
      item.name,
      item.serial_number,
      item.barcode_value,
      item.brand,
      item.model,
      item.location,
      item.assigned_to,
      category?.name,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return (
      (!query || searchable.includes(query)) &&
      (categoryFilter === "all" || item.category_id === categoryFilter) &&
      (statusFilter === "all" || item.status === statusFilter)
    );
  });

  function editItem(item: InventoryItem) {
    setEditingItem(item);
    setForm({
      category_id: item.category_id,
      name: item.name,
      description: item.description ?? "",
      brand: item.brand ?? "",
      model: item.model ?? "",
      item_condition: item.item_condition,
      status: item.status,
      location: item.location ?? "",
      purchase_date: item.purchase_date?.slice(0, 10) ?? "",
      purchase_cost: item.purchase_cost?.toString() ?? "",
      warranty_expires_on: item.warranty_expires_on?.slice(0, 10) ?? "",
    });
  }

  function submitCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    categoryMutation.mutate({
      name: categoryName.trim(),
      code: categoryCode.trim().toUpperCase(),
      description: categoryDescription.trim() || null,
    });
  }

  function submitRequisition(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    requisitionMutation.mutate({
      requester_name: requisitionForm.requester_name.trim(),
      department: requisitionForm.department.trim(),
      category_id: requisitionForm.category_id,
      requested_item: requisitionForm.requested_item.trim(),
      requested_item_id: requisitionForm.requested_item_id || null,
      purpose: requisitionForm.purpose.trim(),
      needed_by: requisitionForm.needed_by || null,
    });
  }

  function submitItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form.category_id || !form.name.trim()) return;
    itemMutation.mutate({ id: editingItem?.id ?? null, payload: itemPayload(form) });
  }

  const activeCategoryOptions = categories.filter(
    (category) => category.is_active || category.id === editingItem?.category_id,
  );
  const pendingRequisitions = requisitions.filter((request) => request.status === "pending");
  const approvedRequisitions = requisitions.filter((request) => request.status === "approved");
  const availableItems = items.filter((item) => item.status === "in_storage");
  const isHandoffPending = issueMutation.isPending || returnMutation.isPending;

  function startHandoff(item: InventoryItem, action: Handoff["action"]) {
    setHandoff({ item, action });
    setHandoffForm({
      ...emptyHandoffForm,
      counterparty_name: action === "return" ? (item.assigned_to ?? "") : "",
      condition: item.item_condition,
    });
  }

  function submitHandoff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!handoff) return;
    if (handoff.action === "issue") {
      issueMutation.mutate({ itemId: handoff.item.id, values: handoffForm });
    } else {
      returnMutation.mutate({ itemId: handoff.item.id, values: handoffForm });
    }
  }

  function printSticker(item: InventoryItem) {
    setStickerItem(item);
    printWithAnimation(`${item.name} sticker`, () => window.print());
  }

  async function downloadSticker(item: InventoryItem, format: "pdf" | "png") {
    try {
      const logoDataUrl = await loadStickerLogo();
      const png = await renderStickerPng(item, logoDataUrl);
      if (format === "png") {
        triggerDownload(png, inventoryStickerFileName(item, "png"));
      } else {
        const document = new jsPDF({
          orientation: "landscape",
          unit: "mm",
          format: [INVENTORY_STICKER_WIDTH_MM, INVENTORY_STICKER_HEIGHT_MM],
        });
        document.addImage(
          await blobToDataUrl(png),
          "PNG",
          0,
          0,
          INVENTORY_STICKER_WIDTH_MM,
          INVENTORY_STICKER_HEIGHT_MM,
        );
        triggerDownload(document.output("blob"), inventoryStickerFileName(item, "pdf"));
      }
    } catch (error) {
      toast.error("Could not download sticker", {
        description: error instanceof Error ? error.message : "The sticker could not be created.",
      });
    }
  }

  async function downloadAllStickers(format: "pdf" | "png") {
    if (items.length === 0) return;
    setDownloadingStickers(format);
    try {
      const logoDataUrl = await loadStickerLogo();
      if (format === "pdf") {
        const document = new jsPDF({
          orientation: "landscape",
          unit: "mm",
          format: [INVENTORY_STICKER_WIDTH_MM, INVENTORY_STICKER_HEIGHT_MM],
        });
        document.setProperties({ title: "Profia Institute inventory stickers" });
        for (const [index, item] of items.entries()) {
          if (index > 0) {
            document.addPage(
              [INVENTORY_STICKER_WIDTH_MM, INVENTORY_STICKER_HEIGHT_MM],
              "landscape",
            );
          }
          const png = await renderStickerPng(item, logoDataUrl);
          document.addImage(
            await blobToDataUrl(png),
            "PNG",
            0,
            0,
            INVENTORY_STICKER_WIDTH_MM,
            INVENTORY_STICKER_HEIGHT_MM,
          );
        }
        triggerDownload(
          document.output("blob"),
          `profiainstitute-inventory-stickers-${new Date().toISOString().slice(0, 10)}.pdf`,
        );
      } else {
        const files: Record<string, Uint8Array> = {};
        for (const item of items) {
          const png = await renderStickerPng(item, logoDataUrl);
          files[inventoryStickerFileName(item, "png")] = new Uint8Array(await png.arrayBuffer());
        }
        const archive = zipSync(files, { level: 6 });
        triggerDownload(
          new Blob([archive], { type: "application/zip" }),
          `profiainstitute-inventory-stickers-${new Date().toISOString().slice(0, 10)}.zip`,
        );
      }
      toast.success(`${items.length} stickers downloaded`, {
        description:
          format === "pdf"
            ? "The PDF contains one print-sized 8 × 5 cm sticker per page."
            : "The ZIP contains a 300 dpi PNG for each inventory item.",
      });
    } catch (error) {
      toast.error("Could not download all stickers", {
        description:
          error instanceof Error ? error.message : "The sticker export could not be created.",
      });
    } finally {
      setDownloadingStickers(null);
    }
  }

  return (
    <div className="space-y-6" data-print-sticker={stickerItem ? "true" : "false"}>
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          .inventory-print-area, .inventory-print-area * { visibility: visible !important; }
          .inventory-print-area { position: absolute; inset: 0; width: 100%; }
          .inventory-no-print { display: none !important; }
          .inventory-print-row { break-inside: avoid; }
          [data-print-sticker="true"] .inventory-print-area { display: none !important; }
          [data-print-sticker="true"] .inventory-sticker-area,
          [data-print-sticker="true"] .inventory-sticker-area * {
            visibility: visible !important;
          }
          [data-print-sticker="true"] .inventory-sticker-area {
            display: flex !important;
            position: absolute;
            inset: 0;
            box-sizing: border-box;
            width: 80mm;
            height: 50mm;
            align-items: center;
            gap: 2mm;
            overflow: hidden;
            padding: 2mm;
            border: 1mm solid #680915;
            border-radius: 2mm;
            background: white;
            color: black;
          }
        }
      `}</style>
      {stickerItem && <InventoryAssetSticker item={stickerItem} />}
      <header className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">
              School operations
            </p>
            <h1 className="mt-2 text-2xl font-bold tracking-tight">Inventory &amp; school store</h1>
            <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
              Keep a traceable register of school equipment and supplies. Item serial numbers and
              scannable barcodes are generated from each item’s category.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge variant="outline">{inventorySummary.total_items} items</Badge>
            <Badge variant="outline">{inventorySummary.in_use_count} in use</Badge>
            <Badge variant="outline">{inventorySummary.maintenance_count} in maintenance</Badge>
            <Badge variant="outline">
              {categories.filter((category) => category.is_active).length} active categories
            </Badge>
          </div>
        </div>
      </header>

      <ModuleNavigation
        label="Inventory views"
        activeId={activeInventoryView}
        items={[
          { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
          { id: "items", label: "Items & categories", icon: PackageSearch },
          { id: "requisitions", label: "Requisitions", icon: ClipboardList },
          { id: "movements", label: "Movements", icon: History },
        ]}
        onSelect={(id) => {
          setActiveInventoryView(id);
          document
            .getElementById(`inventory-${id}`)
            ?.scrollIntoView({ behavior: "smooth", block: "start" });
        }}
      />

      <section
        id="inventory-dashboard"
        className="scroll-mt-28 space-y-4 rounded-xl border border-border bg-card p-4 shadow-sm sm:p-6"
      >
        <div>
          <h2 className="font-semibold">Inventory dashboard</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Value totals use recorded purchase costs; items without a recorded cost are shown
            separately and excluded from the total.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-lg border border-border p-4">
            <p className="text-sm text-muted-foreground">Registered items</p>
            <p className="mt-1 text-2xl font-bold">
              {itemQuery.isLoading
                ? "…"
                : itemQuery.error
                  ? "Unavailable"
                  : inventorySummary.total_items}
            </p>
          </div>
          <div className="rounded-lg border border-border p-4">
            <p className="text-sm text-muted-foreground">Recorded purchase value</p>
            <p className="mt-1 text-2xl font-bold">
              {itemQuery.isLoading
                ? "…"
                : itemQuery.error
                  ? "Unavailable"
                  : (formatKES(inventorySummary.purchase_value) ?? "KES 0")}
            </p>
          </div>
          <div className="rounded-lg border border-border p-4">
            <p className="text-sm text-muted-foreground">Items issued</p>
            <p className="mt-1 text-2xl font-bold">
              {itemQuery.isLoading
                ? "…"
                : itemQuery.error
                  ? "Unavailable"
                  : inventorySummary.in_use_count}
            </p>
          </div>
          <div className="rounded-lg border border-border p-4">
            <p className="text-sm text-muted-foreground">Pending requisitions</p>
            <p className="mt-1 text-2xl font-bold">
              {requisitionQuery.isLoading
                ? "…"
                : requisitionQuery.error
                  ? "Unavailable"
                  : pendingRequisitions.length}
            </p>
          </div>
        </div>
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead className="bg-muted/70 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-3 py-3 font-semibold">Category</th>
                <th className="px-3 py-3 text-right font-semibold">Items</th>
                <th className="px-3 py-3 text-right font-semibold">Recorded value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {itemQuery.isLoading || categoryQuery.isLoading ? (
                <tr>
                  <td colSpan={3} className="px-3 py-4 text-center text-muted-foreground">
                    Loading category totals…
                  </td>
                </tr>
              ) : itemQuery.error ? (
                <tr>
                  <td colSpan={3} className="px-3 py-4 text-center text-destructive">
                    Could not load item values: {itemQuery.error.message}
                  </td>
                </tr>
              ) : categoryQuery.error ? (
                <tr>
                  <td colSpan={3} className="px-3 py-4 text-center text-destructive">
                    Could not load category totals: {categoryQuery.error.message}
                  </td>
                </tr>
              ) : (
                inventorySummary.categories.map((category) => (
                  <tr key={category.category_id}>
                    <td className="px-3 py-3 font-medium">{category.name}</td>
                    <td className="px-3 py-3 text-right">{category.item_count}</td>
                    <td className="px-3 py-3 text-right">
                      {formatKES(category.purchase_value) ?? "KES 0"}
                    </td>
                  </tr>
                ))
              )}
              {!itemQuery.error &&
                !itemQuery.isLoading &&
                !categoryQuery.error &&
                !categoryQuery.isLoading &&
                inventorySummary.categories.length === 0 && (
                  <tr>
                    <td colSpan={3} className="px-3 py-4 text-center text-muted-foreground">
                      No inventory categories are available.
                    </td>
                  </tr>
                )}
            </tbody>
          </table>
          {inventorySummary.unvalued_item_count > 0 && (
            <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
              {inventorySummary.unvalued_item_count} item
              {inventorySummary.unvalued_item_count === 1 ? " has" : "s have"} no purchase cost
              recorded.
            </p>
          )}
        </div>
      </section>

      <section
        id="inventory-items"
        className="scroll-mt-28 grid gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(300px,0.7fr)]"
      >
        <div className="space-y-6">
          <section
            id="inventory-movements"
            className="scroll-mt-28 space-y-4 rounded-xl border border-border bg-card p-4 shadow-sm sm:p-6"
          >
            <div className="flex items-start gap-3">
              <span className="rounded-lg bg-primary/10 p-2 text-primary">
                <Box className="h-5 w-5" />
              </span>
              <div>
                <h2 className="font-semibold">
                  {editingItem ? "Update item record" : "Record an item"}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Serial number and barcode are assigned automatically when an item is saved.
                </p>
              </div>
            </div>
            {categoryQuery.isLoading ? (
              <p className="text-sm text-muted-foreground">Loading inventory categories…</p>
            ) : categoryQuery.error ? (
              <p role="alert" className="text-sm text-destructive">
                Could not load categories: {categoryQuery.error.message}
              </p>
            ) : categories.length === 0 ? (
              <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
                Create a category before recording inventory items.
              </p>
            ) : activeCategoryOptions.length === 0 ? (
              <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
                No active categories are available. Create a category or restore one below.
              </p>
            ) : (
              <form className="grid gap-4 sm:grid-cols-2" onSubmit={submitItem}>
                <label className="grid gap-1.5 text-sm font-medium">
                  Category
                  <select
                    className={selectClass}
                    value={form.category_id}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, category_id: event.target.value }))
                    }
                    required
                  >
                    <option value="">Choose category</option>
                    {activeCategoryOptions.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name} ({category.code}){category.is_active ? "" : " — archived"}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1.5 text-sm font-medium">
                  Item name
                  <Input
                    value={form.name}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, name: event.target.value }))
                    }
                    placeholder="e.g. Laptop, projector, desk"
                    maxLength={160}
                    required
                  />
                </label>
                <label className="grid gap-1.5 text-sm font-medium">
                  Brand
                  <Input
                    value={form.brand}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, brand: event.target.value }))
                    }
                    maxLength={100}
                  />
                </label>
                <label className="grid gap-1.5 text-sm font-medium">
                  Model
                  <Input
                    value={form.model}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, model: event.target.value }))
                    }
                    maxLength={100}
                  />
                </label>
                <label className="grid gap-1.5 text-sm font-medium">
                  Condition
                  <select
                    className={selectClass}
                    value={form.item_condition}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, item_condition: event.target.value }))
                    }
                  >
                    {conditions.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1.5 text-sm font-medium">
                  Inventory status
                  <select
                    className={selectClass}
                    value={form.status}
                    disabled={editingItem?.status === "in_use"}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, status: event.target.value }))
                    }
                  >
                    {statuses
                      .filter(([value]) => value !== "in_use" || editingItem?.status === "in_use")
                      .map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                  </select>
                  {editingItem?.status === "in_use" && (
                    <span className="text-xs font-normal text-muted-foreground">
                      Record the return before changing the status of an issued item.
                    </span>
                  )}
                </label>
                <label className="grid gap-1.5 text-sm font-medium">
                  Location
                  <Input
                    value={form.location}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, location: event.target.value }))
                    }
                    placeholder="e.g. ICT room, office 2"
                    maxLength={120}
                  />
                </label>
                <label className="grid gap-1.5 text-sm font-medium">
                  Purchase date
                  <Input
                    type="date"
                    value={form.purchase_date}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, purchase_date: event.target.value }))
                    }
                  />
                </label>
                <label className="grid gap-1.5 text-sm font-medium">
                  Purchase cost (KES)
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.purchase_cost}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, purchase_cost: event.target.value }))
                    }
                  />
                </label>
                <label className="grid gap-1.5 text-sm font-medium">
                  Warranty expiry
                  <Input
                    type="date"
                    value={form.warranty_expires_on}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        warranty_expires_on: event.target.value,
                      }))
                    }
                  />
                </label>
                <label className="grid gap-1.5 text-sm font-medium sm:col-span-2">
                  Description / notes
                  <Textarea
                    rows={3}
                    value={form.description}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, description: event.target.value }))
                    }
                    maxLength={2_000}
                  />
                </label>
                {editingItem && (
                  <div className="rounded-md bg-muted p-3 text-sm sm:col-span-2">
                    <p className="font-medium">Generated identifiers</p>
                    <p className="mt-1 text-muted-foreground">
                      Serial: {editingItem.serial_number} · Barcode: {editingItem.barcode_value}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Changing the category generates new identifiers; other edits preserve them.
                    </p>
                  </div>
                )}
                <div className="flex gap-2 sm:col-span-2">
                  <Button type="submit" disabled={itemMutation.isPending}>
                    {editingItem ? <Check /> : <Plus />}
                    {itemMutation.isPending
                      ? "Saving…"
                      : editingItem
                        ? "Save changes"
                        : "Save item and generate IDs"}
                  </Button>
                  {editingItem && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setEditingItem(null);
                        setForm(emptyItemForm);
                      }}
                    >
                      <X /> Cancel
                    </Button>
                  )}
                </div>
              </form>
            )}
          </section>

          {handoff && (
            <section className="space-y-4 rounded-xl border border-primary/30 bg-card p-4 shadow-sm sm:p-6">
              <div>
                <h2 className="font-semibold">
                  {handoff.action === "issue" ? "Issue inventory item" : "Receive returned item"}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {handoff.item.name} · {handoff.item.serial_number}
                </p>
              </div>
              <form className="grid gap-4 sm:grid-cols-2" onSubmit={submitHandoff}>
                <label className="grid gap-1.5 text-sm font-medium">
                  {handoff.action === "issue" ? "Issued to" : "Returned by"}
                  <Input
                    value={handoffForm.counterparty_name}
                    onChange={(event) =>
                      setHandoffForm((current) => ({
                        ...current,
                        counterparty_name: event.target.value,
                      }))
                    }
                    maxLength={160}
                    required
                  />
                </label>
                {handoff.action === "issue" ? (
                  <>
                    <label className="grid gap-1.5 text-sm font-medium">
                      Recipient department
                      <Input
                        value={handoffForm.department}
                        onChange={(event) =>
                          setHandoffForm((current) => ({
                            ...current,
                            department: event.target.value,
                          }))
                        }
                        maxLength={120}
                        required
                      />
                    </label>
                    <label className="grid gap-1.5 text-sm font-medium sm:col-span-2">
                      Approved requisition (optional)
                      <select
                        className={selectClass}
                        value={handoffForm.requisition_id}
                        onChange={(event) => {
                          const request = approvedRequisitions.find(
                            (candidate) => candidate.id === event.target.value,
                          );
                          setHandoffForm((current) => ({
                            ...current,
                            requisition_id: event.target.value,
                            counterparty_name: request?.requester_name ?? current.counterparty_name,
                            department: request?.department ?? current.department,
                          }));
                        }}
                      >
                        <option value="">Issue without a requisition</option>
                        {approvedRequisitions
                          .filter(
                            (request) =>
                              request.category_id === handoff.item.category_id &&
                              (!request.requested_item_id ||
                                request.requested_item_id === handoff.item.id),
                          )
                          .map((request) => (
                            <option key={request.id} value={request.id}>
                              {request.requester_name} · {request.requested_item}
                            </option>
                          ))}
                      </select>
                      <span className="text-xs font-normal text-muted-foreground">
                        Linking an approved request checks its category and recipient before issue.
                      </span>
                    </label>
                    <label className="grid gap-1.5 text-sm font-medium">
                      Expected return date
                      <Input
                        type="date"
                        value={handoffForm.expected_return_on}
                        onChange={(event) =>
                          setHandoffForm((current) => ({
                            ...current,
                            expected_return_on: event.target.value,
                          }))
                        }
                      />
                    </label>
                  </>
                ) : (
                  <label className="grid gap-1.5 text-sm font-medium">
                    Condition on return
                    <select
                      className={selectClass}
                      value={handoffForm.condition}
                      onChange={(event) =>
                        setHandoffForm((current) => ({
                          ...current,
                          condition: event.target.value,
                        }))
                      }
                    >
                      {conditions.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="grid gap-1.5 text-sm font-medium sm:col-span-2">
                  Handover notes
                  <Textarea
                    rows={2}
                    value={handoffForm.notes}
                    onChange={(event) =>
                      setHandoffForm((current) => ({ ...current, notes: event.target.value }))
                    }
                    maxLength={1_000}
                  />
                </label>
                <div className="flex gap-2 sm:col-span-2">
                  <Button type="submit" disabled={isHandoffPending}>
                    {handoff.action === "issue" ? <Check /> : <RotateCcw />}
                    {isHandoffPending
                      ? "Saving…"
                      : handoff.action === "issue"
                        ? "Confirm issue"
                        : "Confirm return"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isHandoffPending}
                    onClick={() => setHandoff(null)}
                  >
                    <X /> Cancel
                  </Button>
                </div>
              </form>
            </section>
          )}

          <section className="space-y-4 rounded-xl border border-border bg-card p-4 shadow-sm sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-semibold">Item register</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Search the item name, category, serial, barcode, location, or assignee.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                className="inventory-no-print"
                disabled={filteredItems.length === 0}
                onClick={() => printWithAnimation("Inventory register", () => window.print())}
              >
                Print visible register
              </Button>
              <div className="flex flex-wrap gap-2 inventory-no-print">
                <Button
                  type="button"
                  variant="outline"
                  disabled={items.length === 0 || downloadingStickers !== null}
                  loading={downloadingStickers === "pdf"}
                  onClick={() => void downloadAllStickers("pdf")}
                >
                  <Download className="h-4 w-4" />
                  {downloadingStickers === "pdf"
                    ? "Preparing PDF…"
                    : `All stickers PDF (${items.length})`}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={items.length === 0 || downloadingStickers !== null}
                  loading={downloadingStickers === "png"}
                  onClick={() => void downloadAllStickers("png")}
                >
                  <Archive className="h-4 w-4" />
                  {downloadingStickers === "png"
                    ? "Preparing PNGs…"
                    : `All stickers PNG ZIP (${items.length})`}
                </Button>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3 inventory-no-print">
              <label className="relative sm:col-span-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pl-9"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search inventory"
                  aria-label="Search inventory"
                />
              </label>
              <select
                aria-label="Filter by category"
                className={selectClass}
                value={categoryFilter}
                onChange={(event) => setCategoryFilter(event.target.value)}
              >
                <option value="all">All categories</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter by status"
                className={selectClass}
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
              >
                <option value="all">All statuses</option>
                {statuses.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            {itemQuery.isLoading ? (
              <p className="text-sm text-muted-foreground">Loading inventory…</p>
            ) : itemQuery.error ? (
              <p role="alert" className="text-sm text-destructive">
                Could not load inventory: {itemQuery.error.message}
              </p>
            ) : filteredItems.length === 0 ? (
              <p className="rounded-md bg-muted p-4 text-sm text-muted-foreground">
                {items.length
                  ? "No inventory items match these filters."
                  : "No inventory items recorded yet."}
              </p>
            ) : (
              <div className="inventory-print-area overflow-x-auto rounded-lg border border-border">
                <table className="w-full min-w-[880px] border-collapse text-left text-sm">
                  <thead className="bg-muted/70 text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="px-3 py-3 font-semibold">Item / identifiers</th>
                      <th className="px-3 py-3 font-semibold">Category</th>
                      <th className="px-3 py-3 font-semibold">Condition / status</th>
                      <th className="px-3 py-3 font-semibold">Location / assignment</th>
                      <th className="px-3 py-3 font-semibold">Purchase / warranty</th>
                      <th className="inventory-no-print px-3 py-3 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredItems.map((item) => {
                      const category = categoriesById.get(item.category_id);
                      const statusLabel =
                        statuses.find(([value]) => value === item.status)?.[1] ?? item.status;
                      const conditionLabel =
                        conditions.find(([value]) => value === item.item_condition)?.[1] ??
                        item.item_condition;
                      return (
                        <tr key={item.id} className="inventory-print-row align-top">
                          <td className="px-3 py-3">
                            <p className="font-semibold">{item.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {[item.brand, item.model].filter(Boolean).join(" · ") ||
                                "No brand/model recorded"}
                            </p>
                            <div className="mt-2 w-52">
                              <Code39 value={item.barcode_value} />
                              <p className="mt-1 font-mono text-xs font-medium tracking-wide">
                                {item.serial_number}
                              </p>
                              <p className="font-mono text-[10px] text-muted-foreground">
                                {item.barcode_value}
                              </p>
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <p className="font-medium">{category?.name ?? "Unknown category"}</p>
                            <p className="text-xs text-muted-foreground">{category?.code ?? "—"}</p>
                          </td>
                          <td className="px-3 py-3">
                            <Badge variant="outline">{conditionLabel}</Badge>
                            <p className="mt-2 text-xs text-muted-foreground">{statusLabel}</p>
                          </td>
                          <td className="px-3 py-3">
                            <p>{item.location || "No location recorded"}</p>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {item.assigned_to ? `Assigned: ${item.assigned_to}` : "Unassigned"}
                            </p>
                          </td>
                          <td className="px-3 py-3 text-xs">
                            <p>Value: {formatKES(item.purchase_cost) ?? "Not recorded"}</p>
                            <p>Purchased: {prettyDate(item.purchase_date)}</p>
                            <p className="mt-1">Warranty: {prettyDate(item.warranty_expires_on)}</p>
                          </td>
                          <td className="inventory-no-print px-3 py-3">
                            <div className="flex flex-col gap-2">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => editItem(item)}
                              >
                                <Pencil className="h-4 w-4" /> Edit
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => printSticker(item)}
                              >
                                <Printer className="h-4 w-4" /> Print sticker
                              </Button>
                              <div className="grid grid-cols-2 gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  aria-label={`Download ${item.name} sticker as PDF`}
                                  onClick={() => void downloadSticker(item, "pdf")}
                                >
                                  <Download className="h-4 w-4" /> PDF
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  aria-label={`Download ${item.name} sticker as PNG`}
                                  onClick={() => void downloadSticker(item, "png")}
                                >
                                  <Download className="h-4 w-4" /> PNG
                                </Button>
                              </div>
                              {item.status === "in_storage" && (
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() => startHandoff(item, "issue")}
                                >
                                  <Check className="h-4 w-4" /> Issue
                                </Button>
                              )}
                              {item.status === "in_use" && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => startHandoff(item, "return")}
                                >
                                  <RotateCcw className="h-4 w-4" /> Receive
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        <aside id="inventory-requisitions" className="scroll-mt-28 space-y-6">
          <section className="space-y-4 rounded-xl border border-border bg-card p-4 shadow-sm sm:p-6">
            <div className="flex items-start gap-3">
              <span className="rounded-lg bg-primary/10 p-2 text-primary">
                <Plus className="h-5 w-5" />
              </span>
              <div>
                <h2 className="font-semibold">Add a category</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  The category code prefixes generated serial numbers and barcodes.
                </p>
              </div>
            </div>
            <form className="space-y-3" onSubmit={submitCategory}>
              <label className="grid gap-1.5 text-sm font-medium">
                Category name
                <Input
                  value={categoryName}
                  onChange={(event) => setCategoryName(event.target.value)}
                  placeholder="e.g. Computers"
                  maxLength={100}
                  required
                />
              </label>
              <label className="grid gap-1.5 text-sm font-medium">
                Category code
                <Input
                  value={categoryCode}
                  onChange={(event) =>
                    setCategoryCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))
                  }
                  placeholder="e.g. COMP"
                  minLength={2}
                  maxLength={8}
                  pattern="[A-Z0-9]{2,8}"
                  required
                />
                <span className="text-xs font-normal text-muted-foreground">
                  2–8 letters or numbers. Examples: COMP, FURN, LAB.
                </span>
              </label>
              <label className="grid gap-1.5 text-sm font-medium">
                Description
                <Textarea
                  rows={2}
                  value={categoryDescription}
                  onChange={(event) => setCategoryDescription(event.target.value)}
                  maxLength={500}
                />
              </label>
              <Button type="submit" disabled={categoryMutation.isPending}>
                <Plus />
                {categoryMutation.isPending ? "Creating…" : "Create category"}
              </Button>
            </form>
            <div className="space-y-2 border-t border-border pt-4">
              <h3 className="text-sm font-semibold">Categories</h3>
              {categoryQuery.isLoading ? (
                <p className="text-sm text-muted-foreground">Loading categories…</p>
              ) : categoryQuery.error ? (
                <p role="alert" className="text-sm text-destructive">
                  Could not load categories: {categoryQuery.error.message}
                </p>
              ) : categories.length === 0 ? (
                <p className="text-sm text-muted-foreground">No categories created.</p>
              ) : (
                <ul className="space-y-2">
                  {categories.map((category) => (
                    <li
                      key={category.id}
                      className="flex items-center justify-between gap-3 rounded-md border border-border p-3"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{category.name}</span>
                        <span className="font-mono text-xs text-muted-foreground">
                          {category.code} ·{" "}
                          {items.filter((item) => item.category_id === category.id).length} items
                        </span>
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={categoryStatusMutation.isPending}
                        onClick={() =>
                          categoryStatusMutation.mutate({
                            id: category.id,
                            is_active: !category.is_active,
                          })
                        }
                      >
                        {category.is_active ? (
                          <>
                            <Archive className="h-4 w-4" /> Archive
                          </>
                        ) : (
                          <>
                            <Check className="h-4 w-4" /> Restore
                          </>
                        )}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
          <section className="space-y-4 rounded-xl border border-border bg-card p-4 shadow-sm sm:p-6">
            <div className="flex items-start gap-3">
              <span className="rounded-lg bg-primary/10 p-2 text-primary">
                <ClipboardList className="h-5 w-5" />
              </span>
              <div>
                <h2 className="font-semibold">New requisition</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Record one serialized item request on behalf of a staff member and route it for
                  approval. Submit a separate request for each item.
                </p>
              </div>
            </div>
            <form className="space-y-3" onSubmit={submitRequisition}>
              <label className="grid gap-1.5 text-sm font-medium">
                Requested for
                <Input
                  value={requisitionForm.requester_name}
                  onChange={(event) =>
                    setRequisitionForm((current) => ({
                      ...current,
                      requester_name: event.target.value,
                    }))
                  }
                  maxLength={160}
                  required
                />
              </label>
              <label className="grid gap-1.5 text-sm font-medium">
                Department
                <Input
                  value={requisitionForm.department}
                  onChange={(event) =>
                    setRequisitionForm((current) => ({
                      ...current,
                      department: event.target.value,
                    }))
                  }
                  maxLength={120}
                  required
                />
              </label>
              <label className="grid gap-1.5 text-sm font-medium">
                Category
                <select
                  className={selectClass}
                  value={requisitionForm.category_id}
                  onChange={(event) =>
                    setRequisitionForm((current) => ({
                      ...current,
                      category_id: event.target.value,
                      requested_item_id: "",
                    }))
                  }
                  required
                >
                  <option value="">Choose category</option>
                  {categories
                    .filter((category) => category.is_active)
                    .map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                </select>
              </label>
              <label className="grid gap-1.5 text-sm font-medium">
                Item requested
                <Input
                  value={requisitionForm.requested_item}
                  onChange={(event) =>
                    setRequisitionForm((current) => ({
                      ...current,
                      requested_item: event.target.value,
                    }))
                  }
                  placeholder="e.g. Laptop for field work"
                  maxLength={160}
                  required
                />
              </label>
              <label className="grid gap-1.5 text-sm font-medium">
                Available item (optional)
                <select
                  className={selectClass}
                  value={requisitionForm.requested_item_id}
                  onChange={(event) => {
                    const item = availableItems.find(
                      (candidate) => candidate.id === event.target.value,
                    );
                    setRequisitionForm((current) => ({
                      ...current,
                      requested_item_id: event.target.value,
                      category_id: item?.category_id ?? current.category_id,
                      requested_item: item?.name ?? current.requested_item,
                    }));
                  }}
                >
                  <option value="">Request an item from this category</option>
                  {availableItems
                    .filter(
                      (item) =>
                        !requisitionForm.category_id ||
                        item.category_id === requisitionForm.category_id,
                    )
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} · {item.serial_number}
                      </option>
                    ))}
                </select>
              </label>
              <label className="grid gap-1.5 text-sm font-medium">
                Purpose / justification
                <Textarea
                  rows={3}
                  value={requisitionForm.purpose}
                  onChange={(event) =>
                    setRequisitionForm((current) => ({
                      ...current,
                      purpose: event.target.value,
                    }))
                  }
                  maxLength={2_000}
                  required
                />
              </label>
              <label className="grid gap-1.5 text-sm font-medium">
                Needed by
                <Input
                  type="date"
                  value={requisitionForm.needed_by}
                  onChange={(event) =>
                    setRequisitionForm((current) => ({
                      ...current,
                      needed_by: event.target.value,
                    }))
                  }
                />
              </label>
              <Button
                type="submit"
                disabled={
                  requisitionMutation.isPending ||
                  categories.filter((category) => category.is_active).length === 0
                }
              >
                <ClipboardList />
                {requisitionMutation.isPending ? "Submitting…" : "Submit requisition"}
              </Button>
            </form>

            <div className="space-y-3 border-t border-border pt-4">
              <div>
                <h3 className="font-semibold">Requisitions</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Approve or reject requests. Approved requests can be linked when an item is
                  issued.
                </p>
              </div>
              <label className="grid gap-1.5 text-xs font-medium">
                Review note
                <Input
                  value={reviewNote}
                  onChange={(event) => setReviewNote(event.target.value)}
                  maxLength={500}
                  placeholder="Optional note for the next decision"
                />
              </label>
              {requisitionQuery.isLoading ? (
                <p className="text-sm text-muted-foreground">Loading requisitions…</p>
              ) : requisitionQuery.error ? (
                <p role="alert" className="text-sm text-destructive">
                  Could not load requisitions: {requisitionQuery.error.message}
                </p>
              ) : requisitions.length === 0 ? (
                <p className="text-sm text-muted-foreground">No requisitions recorded.</p>
              ) : (
                <ul className="max-h-[36rem] space-y-3 overflow-y-auto">
                  {requisitions.map((request) => (
                    <li key={request.id} className="space-y-2 rounded-md border border-border p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold">{request.requested_item}</p>
                          <p className="text-xs text-muted-foreground">
                            {request.requester_name} · {request.department}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {categoriesById.get(request.category_id)?.name ?? "Unknown category"}
                            {request.needed_by ? ` · Needed ${prettyDate(request.needed_by)}` : ""}
                          </p>
                        </div>
                        <Badge variant="outline">{request.status}</Badge>
                      </div>
                      <p className="text-xs">{request.purpose}</p>
                      {request.review_note && (
                        <p className="text-xs text-muted-foreground">
                          Review note: {request.review_note}
                        </p>
                      )}
                      {request.fulfilled_item_id && (
                        <p className="text-xs text-muted-foreground">
                          Issued asset:{" "}
                          {itemsById.get(request.fulfilled_item_id)?.serial_number ??
                            "Item record unavailable"}
                        </p>
                      )}
                      {request.status === "pending" && (
                        <div className="flex gap-2">
                          <Button
                            type="button"
                            size="sm"
                            disabled={reviewMutation.isPending}
                            onClick={() =>
                              reviewMutation.mutate({ id: request.id, decision: "approved" })
                            }
                          >
                            <Check /> Approve
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={reviewMutation.isPending}
                            onClick={() =>
                              reviewMutation.mutate({ id: request.id, decision: "rejected" })
                            }
                          >
                            <X /> Reject
                          </Button>
                        </div>
                      )}
                      {request.status === "approved" && (
                        <p className="text-xs text-primary">Ready to link when issuing an item.</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
          <p className="rounded-lg border border-border bg-muted/50 p-4 text-xs leading-relaxed text-muted-foreground">
            Keep the serial label attached to the item. Scanning the Code 39 barcode gives its
            category-based asset code; search the same code in this register to find the full
            record. Retire or mark missing items instead of deleting records.
          </p>
        </aside>
      </section>

      <section className="space-y-4 rounded-xl border border-border bg-card p-4 shadow-sm sm:p-6">
        <div className="flex items-start gap-3">
          <span className="rounded-lg bg-primary/10 p-2 text-primary">
            <RotateCcw className="h-5 w-5" />
          </span>
          <div>
            <h2 className="font-semibold">Custody and movement history</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Each issue and return records the item, person taking or returning it, administrator
              recording the handover, department, condition, and date.
            </p>
          </div>
        </div>
        {movementQuery.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading custody history…</p>
        ) : movementQuery.error ? (
          <p role="alert" className="text-sm text-destructive">
            Could not load custody history: {movementQuery.error.message}
          </p>
        ) : movements.length === 0 ? (
          <p className="text-sm text-muted-foreground">No inventory issues or returns recorded.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="bg-muted/70 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-3 py-3 font-semibold">Date / action</th>
                  <th className="px-3 py-3 font-semibold">Item</th>
                  <th className="px-3 py-3 font-semibold">Person</th>
                  <th className="px-3 py-3 font-semibold">Recorded by</th>
                  <th className="px-3 py-3 font-semibold">Condition / due date</th>
                  <th className="px-3 py-3 font-semibold">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {movements.map((movement) => {
                  return (
                    <tr key={movement.id} className="align-top">
                      <td className="px-3 py-3">
                        <p className="font-medium">
                          {movement.event_type === "issued" ? "Issued" : "Returned"}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {new Date(movement.created_at).toLocaleString()}
                        </p>
                      </td>
                      <td className="px-3 py-3">
                        <p className="font-medium">{movement.item_name}</p>
                        <p className="font-mono text-xs text-muted-foreground">
                          {movement.serial_number}
                        </p>
                        <p className="font-mono text-[10px] text-muted-foreground">
                          {movement.barcode_value}
                        </p>
                      </td>
                      <td className="px-3 py-3">
                        <p>{movement.counterparty_name}</p>
                        <p className="text-xs text-muted-foreground">
                          {movement.event_type === "issued" ? "Received item" : "Returned item"}
                          {movement.department ? ` · ${movement.department}` : ""}
                        </p>
                      </td>
                      <td className="px-3 py-3">{movement.actor_name}</td>
                      <td className="px-3 py-3">
                        <p>{movement.item_condition}</p>
                        {movement.expected_return_on && (
                          <p className="text-xs text-muted-foreground">
                            Due {prettyDate(movement.expected_return_on)}
                          </p>
                        )}
                      </td>
                      <td className="max-w-56 whitespace-normal px-3 py-3 text-xs">
                        {movement.notes || "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
