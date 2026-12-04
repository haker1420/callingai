import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Plus, Trash2, Edit2, Loader2, FileText, CheckCircle2 } from "lucide-react";

export interface SavedWhatsAppTemplate {
  id: string;
  name: string;
  template_type: "text" | "template" | "media";
  template_name?: string | null;
  template_language?: string | null;
  body_text?: string | null;
  media_url?: string | null;
  media_type?: string | null;
  is_active: boolean;
  created_at: string;
}

export default function WhatsAppTemplatesPanel() {
  const { toast } = useToast();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [templateType, setTemplateType] = useState<"text" | "template" | "media">("text");
  const [templateName, setTemplateName] = useState("");
  const [templateLanguage, setTemplateLanguage] = useState("en");
  const [bodyText, setBodyText] = useState("");
  const [mediaUrl, setMediaUrl] = useState("");
  const [mediaType, setMediaType] = useState("image");

  const { data, isLoading } = useQuery<{ templates: SavedWhatsAppTemplate[] }>({
    queryKey: ["/api/whatsapp/templates"],
  });

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setTemplateType("text");
    setTemplateName("");
    setTemplateLanguage("en");
    setBodyText("");
    setMediaUrl("");
    setMediaType("image");
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name,
        templateType,
        templateName: templateType === "template" ? templateName : null,
        templateLanguage,
        bodyText,
        mediaUrl: templateType === "media" ? mediaUrl : null,
        mediaType: templateType === "media" ? mediaType : null,
      };
      const res = editingId
        ? await apiRequest("PUT", `/api/whatsapp/templates/${editingId}`, payload)
        : await apiRequest("POST", "/api/whatsapp/templates", payload);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to save template");
      return json;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/whatsapp/templates"] });
      toast({ title: editingId ? "Template Updated" : "WhatsApp Template Created" });
      resetForm();
    },
    onError: (err: any) => {
      toast({ title: "Could not save template", description: err?.message, variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("DELETE", `/api/whatsapp/templates/${id}`);
      if (!res.ok) throw new Error("Failed to delete");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/whatsapp/templates"] });
      toast({ title: "Template Deleted" });
    },
  });

  const startEdit = (t: SavedWhatsAppTemplate) => {
    setEditingId(t.id);
    setName(t.name);
    setTemplateType((t.template_type as any) || "text");
    setTemplateName(t.template_name || "");
    setTemplateLanguage(t.template_language || "en");
    setBodyText(t.body_text || "");
    setMediaUrl(t.media_url || "");
    setMediaType(t.media_type || "image");
  };

  const templates = data?.templates || [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <Card className="lg:col-span-5">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Plus className="h-4 w-4 text-emerald-500" />
            {editingId ? "Edit WhatsApp Template" : "Create WhatsApp Template"}
          </CardTitle>
          <CardDescription>
            Save multiple WhatsApp messages/templates and assign them to any IVR campaign (e.g. Press 1 → Send Brochure).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3.5">
          <div className="space-y-1.5">
            <Label>Template Label *</Label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Brochure + Pricing Link"
            />
          </div>

          <div className="space-y-1.5">
            <Label>Message Type</Label>
            <Select value={templateType} onValueChange={(v: any) => setTemplateType(v)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="text">Text Message</SelectItem>
                <SelectItem value="template">Approved Meta/WhatsApp Template</SelectItem>
                <SelectItem value="media">Media (Image / PDF / Video)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {templateType === "template" && (
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <Label>Approved Template Name *</Label>
                <Input
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                  placeholder="order_confirm_v1"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Language</Label>
                <Input
                  value={templateLanguage}
                  onChange={(e) => setTemplateLanguage(e.target.value)}
                  placeholder="en"
                />
              </div>
            </div>
          )}

          {templateType === "media" && (
            <div className="grid grid-cols-3 gap-2.5">
              <div className="col-span-2 space-y-1.5">
                <Label>Media URL *</Label>
                <Input
                  value={mediaUrl}
                  onChange={(e) => setMediaUrl(e.target.value)}
                  placeholder="https://.../brochure.pdf"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Type</Label>
                <Select value={mediaType} onValueChange={setMediaType}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="image">Image</SelectItem>
                    <SelectItem value="document">PDF/Doc</SelectItem>
                    <SelectItem value="video">Video</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label>{templateType === "template" ? "Variable 1 (optional)" : templateType === "media" ? "Caption" : "Message Text *"}</Label>
            <Textarea
              rows={4}
              value={bodyText}
              onChange={(e) => setBodyText(e.target.value)}
              placeholder="Hi {{name}}, thank you for confirming! Here is our brochure & booking link: https://..."
            />
            <p className="text-[11px] text-muted-foreground">
              Dynamic placeholders: <code>{"{{name}}"}</code> and <code>{"{{phone}}"}</code>
            </p>
          </div>

          <div className="flex gap-2 pt-1">
            <Button
              onClick={() => saveMutation.mutate()}
              disabled={saveMutation.isPending}
              className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              {saveMutation.isPending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              {editingId ? "Update Template" : "Save Template"}
            </Button>
            {editingId && (
              <Button variant="outline" onClick={resetForm}>
                Cancel
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Card className="lg:col-span-7">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <FileText className="h-4 w-4 text-indigo-500" />
            Saved Templates ({templates.length})
          </CardTitle>
          <CardDescription>
            All templates below can be assigned to any IVR keypad option (e.g. Press 1 → Send WhatsApp).
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin" /></div>
          ) : templates.length === 0 ? (
            <div className="rounded-xl border border-dashed p-10 text-center text-xs text-muted-foreground">
              No saved WhatsApp templates yet. Create your first template on the left.
            </div>
          ) : (
            <div className="space-y-2.5">
              {templates.map((t) => (
                <div key={t.id} className="rounded-xl border p-3.5 flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-sm">{t.name}</span>
                      <Badge variant="outline" className="text-[10px] uppercase">
                        {t.template_type}
                      </Badge>
                      {t.template_name && (
                        <Badge className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 text-[10px]">
                          <CheckCircle2 className="h-2.5 w-2.5 mr-1" />
                          {t.template_name} ({t.template_language || "en"})
                        </Badge>
                      )}
                    </div>
                    {t.body_text && (
                      <p className="text-xs text-muted-foreground line-clamp-2 whitespace-pre-wrap">
                        {t.body_text}
                      </p>
                    )}
                    {t.media_url && (
                      <p className="text-[11px] font-mono text-indigo-500 truncate">{t.media_url}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button size="icon" variant="ghost" onClick={() => startEdit(t)}>
                      <Edit2 className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="text-rose-500 hover:text-rose-600"
                      onClick={() => deleteMutation.mutate(t.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
