import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { Loader2, MessageSquare, Send, AlertCircle, ExternalLink } from "lucide-react";
import { useLocation } from "wouter";

interface SendWhatsAppDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultPhone?: string;
  contactName?: string;
  callId?: string;
  source?: "dialer" | "call_detail" | "manual";
}

export function SendWhatsAppDialog({
  open,
  onOpenChange,
  defaultPhone = "",
  contactName = "",
  callId,
  source = "manual",
}: SendWhatsAppDialogProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();

  const [phone, setPhone] = useState(defaultPhone);
  const [messageType, setMessageType] = useState<"template" | "text" | "media">("template");
  const [messageBody, setMessageBody] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [templateLanguage, setTemplateLanguage] = useState("en");
  const [field1, setField1] = useState(contactName || "");
  const [field2, setField2] = useState("");
  const [mediaType, setMediaType] = useState<"image" | "video" | "document" | "audio">("document");
  const [mediaUrl, setMediaUrl] = useState("");
  const [caption, setCaption] = useState("");

  useEffect(() => {
    if (open) {
      setPhone(defaultPhone || "");
      if (contactName && !field1) setField1(contactName);
    }
  }, [open, defaultPhone, contactName]);

  const { data: waConfig } = useQuery<any>({
    queryKey: ["/api/whatsapp/config"],
    enabled: open,
  });

  useEffect(() => {
    if (open && waConfig?.followupTemplateName && !templateName) {
      setTemplateName(waConfig.followupTemplateName);
      if (waConfig.followupTemplateLanguage) {
        setTemplateLanguage(waConfig.followupTemplateLanguage);
      }
    }
  }, [open, waConfig]);

  const sendMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/whatsapp/send", {
        phoneNumber: phone,
        messageType,
        messageBody: messageType === "text" ? messageBody : undefined,
        templateName: messageType === "template" ? templateName : undefined,
        templateLanguage: messageType === "template" ? templateLanguage : undefined,
        field1: messageType === "template" ? field1 : undefined,
        field2: messageType === "template" ? field2 : undefined,
        mediaType: messageType === "media" ? mediaType : undefined,
        mediaUrl: messageType === "media" ? mediaUrl : undefined,
        caption: messageType === "media" ? caption : undefined,
        contactName: contactName || undefined,
        callId: callId || undefined,
        source,
      });
      return res.json();
    },
    onSuccess: (data) => {
      toast({
        title: "WhatsApp Sent",
        description: data?.message || `Message sent to ${phone}`,
      });
      queryClient.invalidateQueries({ queryKey: ["/api/whatsapp/logs"] });
      setMessageBody("");
      onOpenChange(false);
    },
    onError: (err: any) => {
      toast({
        title: "Failed to send WhatsApp",
        description: err?.message || "Please check your WhatsApp API setup and template name.",
        variant: "destructive",
      });
    },
  });

  const isConfigured = Boolean(waConfig?.configured && waConfig?.enabled);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MessageSquare className="h-5 w-5 text-emerald-500" />
            Send WhatsApp Message
          </DialogTitle>
          <DialogDescription>
            Send a WhatsApp message directly via your connected WhatsApp API.
          </DialogDescription>
        </DialogHeader>

        {waConfig && !isConfigured ? (
          <Alert>
            <AlertCircle className="h-4 w-4 text-amber-500" />
            <AlertDescription className="flex flex-col gap-2">
              <span>Your WhatsApp API is not connected yet. Connect your Vendor UID & API Token in 30 seconds.</span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  onClick={() => {
                    onOpenChange(false);
                    setLocation("/app/whatsapp");
                  }}
                >
                  Open WhatsApp Setup
                </Button>
                {waConfig?.signupUrl && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => window.open(waConfig.signupUrl, "_blank", "noopener,noreferrer")}
                  >
                    Get WhatsApp API <ExternalLink className="h-3.5 w-3.5 ml-1" />
                  </Button>
                )}
              </div>
            </AlertDescription>
          </Alert>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Recipient Phone (with country code)</Label>
              <Input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="919876543210"
              />
            </div>

            <Tabs value={messageType} onValueChange={(v) => setMessageType(v as any)}>
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="template">Template</TabsTrigger>
                <TabsTrigger value="text">Text (24h)</TabsTrigger>
                <TabsTrigger value="media">Media</TabsTrigger>
              </TabsList>

              <TabsContent value="template" className="space-y-3 pt-2">
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2 space-y-1">
                    <Label className="text-xs">Approved Template Name</Label>
                    <Input
                      value={templateName}
                      onChange={(e) => setTemplateName(e.target.value)}
                      placeholder="e.g. call_followup"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Language</Label>
                    <Input
                      value={templateLanguage}
                      onChange={(e) => setTemplateLanguage(e.target.value)}
                      placeholder="en"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs">Variable 1 (field_1)</Label>
                    <Input
                      value={field1}
                      onChange={(e) => setField1(e.target.value)}
                      placeholder="Optional"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Variable 2 (field_2)</Label>
                    <Input
                      value={field2}
                      onChange={(e) => setField2(e.target.value)}
                      placeholder="Optional"
                    />
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="text" className="space-y-2 pt-2">
                <Label className="text-xs">Message Text (works within 24h customer chat window)</Label>
                <Textarea
                  rows={4}
                  value={messageBody}
                  onChange={(e) => setMessageBody(e.target.value)}
                  placeholder="Type your WhatsApp message..."
                />
              </TabsContent>

              <TabsContent value="media" className="space-y-3 pt-2">
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs">Media Type</Label>
                    <Select value={mediaType} onValueChange={(v: any) => setMediaType(v)}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="document">Document (PDF)</SelectItem>
                        <SelectItem value="image">Image</SelectItem>
                        <SelectItem value="video">Video</SelectItem>
                        <SelectItem value="audio">Audio</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="col-span-2 space-y-1">
                    <Label className="text-xs">Public Media URL</Label>
                    <Input
                      value={mediaUrl}
                      onChange={(e) => setMediaUrl(e.target.value)}
                      placeholder="https://example.com/brochure.pdf"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Caption (optional)</Label>
                  <Input
                    value={caption}
                    onChange={(e) => setCaption(e.target.value)}
                    placeholder="Here is the brochure we discussed"
                  />
                </div>
              </TabsContent>
            </Tabs>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {isConfigured && (
            <Button
              onClick={() => sendMutation.mutate()}
              disabled={sendMutation.isPending || !phone.trim()}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              {sendMutation.isPending ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Send className="h-4 w-4 mr-2" />
              )}
              Send WhatsApp
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
