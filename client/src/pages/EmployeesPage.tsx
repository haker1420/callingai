import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import {
  Users,
  UserPlus,
  Shield,
  PhoneCall,
  Clock,
  Coins,
  Pencil,
  Trash2,
  Loader2,
  CheckCircle2,
  Circle,
} from "lucide-react";

interface EmployeePermissions {
  dialer: boolean;
  live_monitor: boolean;
  calls_view_all: boolean;
  calls_view_own: boolean;
  agents_manage: boolean;
  campaigns_manage: boolean;
  contacts_manage: boolean;
  whatsapp_send: boolean;
  analytics_view: boolean;
  billing_view: boolean;
  developers_manage: boolean;
}

interface Employee {
  id: string;
  name: string;
  email: string;
  phone: string;
  rolePreset: string;
  permissions: EmployeePermissions;
  dailyCreditLimit: number;
  availabilityStatus: "available" | "on_break" | "offline";
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  stats: {
    callsToday: number;
    callsTotal: number;
    talkSecondsToday: number;
    creditsUsedToday: number;
  };
}

const PERMISSION_META: Array<{ key: keyof EmployeePermissions; label: string; desc: string }> = [
  { key: "dialer", label: "Human Call Dialer", desc: "Place live browser calls to customers" },
  { key: "live_monitor", label: "Live Monitor & Takeover", desc: "Silent listen-in & barge-in on live AI calls" },
  { key: "calls_view_own", label: "View Own Call History", desc: "See own calls & play recordings" },
  { key: "calls_view_all", label: "View All Team Calls", desc: "Audit all company calls & recordings" },
  { key: "agents_manage", label: "Manage AI Agents", desc: "Create and edit AI voice agents" },
  { key: "campaigns_manage", label: "Manage Campaigns", desc: "Create and run bulk outbound campaigns" },
  { key: "contacts_manage", label: "Manage Contacts", desc: "View and upload leads & contacts" },
  { key: "whatsapp_send", label: "Send WhatsApp", desc: "Send WhatsApp messages (token stays hidden)" },
  { key: "analytics_view", label: "View Analytics", desc: "Access performance charts & reports" },
  { key: "billing_view", label: "View Billing & Credits", desc: "View credit balance & billing history" },
  { key: "developers_manage", label: "API & Webhooks", desc: "Manage developer API keys & webhooks" },
];

const PRESETS: Record<string, { label: string; permissions: EmployeePermissions }> = {
  human_agent: {
    label: "Human Calling Agent",
    permissions: {
      dialer: true,
      live_monitor: false,
      calls_view_all: false,
      calls_view_own: true,
      agents_manage: false,
      campaigns_manage: false,
      contacts_manage: true,
      whatsapp_send: true,
      analytics_view: false,
      billing_view: false,
      developers_manage: false,
    },
  },
  supervisor: {
    label: "Supervisor / Team Lead",
    permissions: {
      dialer: true,
      live_monitor: true,
      calls_view_all: true,
      calls_view_own: true,
      agents_manage: false,
      campaigns_manage: true,
      contacts_manage: true,
      whatsapp_send: true,
      analytics_view: true,
      billing_view: false,
      developers_manage: false,
    },
  },
  campaign_manager: {
    label: "AI & Campaign Manager",
    permissions: {
      dialer: false,
      live_monitor: true,
      calls_view_all: true,
      calls_view_own: true,
      agents_manage: true,
      campaigns_manage: true,
      contacts_manage: true,
      whatsapp_send: true,
      analytics_view: true,
      billing_view: false,
      developers_manage: false,
    },
  },
  full_manager: {
    label: "Operations Manager",
    permissions: {
      dialer: true,
      live_monitor: true,
      calls_view_all: true,
      calls_view_own: true,
      agents_manage: true,
      campaigns_manage: true,
      contacts_manage: true,
      whatsapp_send: true,
      analytics_view: true,
      billing_view: false,
      developers_manage: false,
    },
  },
};

function formatTalk(sec: number) {
  if (!sec) return "0m 0s";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

export default function EmployeesPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery<{ employees: Employee[] }>({
    queryKey: ["/api/employees"],
  });

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState("");
  const [rolePreset, setRolePreset] = useState("human_agent");
  const [permissions, setPermissions] = useState<EmployeePermissions>({ ...PRESETS.human_agent.permissions });
  const [dailyCreditLimit, setDailyCreditLimit] = useState("0");

  const openCreate = () => {
    setEditing(null);
    setName("");
    setEmail("");
    setPassword("");
    setPhone("");
    setRolePreset("human_agent");
    setPermissions({ ...PRESETS.human_agent.permissions });
    setDailyCreditLimit("0");
    setDialogOpen(true);
  };

  const openEdit = (emp: Employee) => {
    setEditing(emp);
    setName(emp.name);
    setEmail(emp.email);
    setPassword("");
    setPhone(emp.phone || "");
    setRolePreset(emp.rolePreset || "custom");
    setPermissions({ ...PRESETS.human_agent.permissions, ...(emp.permissions || {}) });
    setDailyCreditLimit(String(emp.dailyCreditLimit || 0));
    setDialogOpen(true);
  };

  const applyPreset = (presetKey: string) => {
    setRolePreset(presetKey);
    if (PRESETS[presetKey]) {
      setPermissions({ ...PRESETS[presetKey].permissions });
    }
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (editing) {
        const res = await apiRequest("PATCH", `/api/employees/${editing.id}`, {
          name,
          phone,
          password: password || undefined,
          rolePreset,
          permissions,
          dailyCreditLimit: Number(dailyCreditLimit) || 0,
        });
        return res.json();
      }
      const res = await apiRequest("POST", "/api/employees", {
        name,
        email,
        password,
        phone,
        rolePreset,
        permissions,
        dailyCreditLimit: Number(dailyCreditLimit) || 0,
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/employees"] });
      setDialogOpen(false);
      toast({
        title: editing ? "Employee updated" : "Employee created",
        description: editing
          ? `${name}'s permissions have been updated.`
          : `${name} can now log in at ${window.location.origin}/login with ${email}.`,
      });
    },
    onError: (err: any) => {
      toast({
        title: "Save failed",
        description: err?.message || "Could not save employee.",
        variant: "destructive",
      });
    },
  });

  const toggleActiveMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      await apiRequest("PATCH", `/api/employees/${id}`, { isActive });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/employees"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/employees/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/employees"] });
      toast({ title: "Employee removed" });
    },
  });

  const employees = data?.employees || [];
  const onlineCount = employees.filter((e) => e.isActive && e.availabilityStatus === "available").length;
  const teamCallsToday = employees.reduce((sum, e) => sum + (e.stats?.callsToday || 0), 0);
  const teamTalkToday = employees.reduce((sum, e) => sum + (e.stats?.talkSecondsToday || 0), 0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2.5">
            <Users className="h-6 w-6 text-indigo-500" />
            Employees &amp; Role Permissions
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Create staff accounts for human calling agents, supervisors, or campaign managers with custom permissions and daily credit caps.
          </p>
        </div>

        <Button onClick={openCreate} className="bg-indigo-600 hover:bg-indigo-700 text-white">
          <UserPlus className="h-4 w-4 mr-2" />
          Add Employee
        </Button>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-5 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground">Total Employees</p>
              <p className="text-2xl font-bold mt-1">{employees.length}</p>
            </div>
            <Users className="h-7 w-7 text-indigo-500/80" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground">Available Now</p>
              <p className="text-2xl font-bold mt-1 text-emerald-600">{onlineCount}</p>
            </div>
            <CheckCircle2 className="h-7 w-7 text-emerald-500/80" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground">Team Calls Today</p>
              <p className="text-2xl font-bold mt-1">{teamCallsToday}</p>
            </div>
            <PhoneCall className="h-7 w-7 text-sky-500/80" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5 flex items-center justify-between">
            <div>
              <p className="text-xs text-muted-foreground">Talk Time Today</p>
              <p className="text-2xl font-bold mt-1">{formatTalk(teamTalkToday)}</p>
            </div>
            <Clock className="h-7 w-7 text-amber-500/80" />
          </CardContent>
        </Card>
      </div>

      {/* Employee Directory Table */}
      <Card>
        <CardHeader>
          <CardTitle>Team Members</CardTitle>
          <CardDescription>
            Employees log in at <strong>{window.location.origin}/login</strong> with their assigned email &amp; password.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex justify-center py-10">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : employees.length === 0 ? (
            <div className="text-center py-12 space-y-3">
              <Shield className="h-10 w-10 mx-auto text-muted-foreground" />
              <p className="font-medium">No employees added yet</p>
              <p className="text-xs text-muted-foreground max-w-md mx-auto">
                Add your first human calling agent or supervisor and assign only the exact permissions they need.
              </p>
              <Button size="sm" onClick={openCreate}>
                <UserPlus className="h-4 w-4 mr-1.5" />
                Create First Employee
              </Button>
            </div>
          ) : (
            <div className="rounded-md border overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Employee</TableHead>
                    <TableHead>Role &amp; Permissions</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Today's Activity</TableHead>
                    <TableHead>Daily Credit Cap</TableHead>
                    <TableHead>Active</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {employees.map((emp) => {
                    const enabledPerms = PERMISSION_META.filter((p) => emp.permissions?.[p.key]);
                    return (
                      <TableRow key={emp.id}>
                        <TableCell>
                          <div className="font-semibold text-sm">{emp.name}</div>
                          <div className="text-xs text-muted-foreground">{emp.email}</div>
                          {emp.phone && <div className="text-xs font-mono text-muted-foreground">{emp.phone}</div>}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="mb-1.5 text-[11px]">
                            {PRESETS[emp.rolePreset]?.label || "Custom Role"}
                          </Badge>
                          <div className="flex flex-wrap gap-1 max-w-xs">
                            {enabledPerms.slice(0, 4).map((p) => (
                              <span
                                key={p.key}
                                className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground"
                              >
                                {p.label}
                              </span>
                            ))}
                            {enabledPerms.length > 4 && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                                +{enabledPerms.length - 4} more
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <span className="inline-flex items-center gap-1.5 text-xs capitalize">
                            <Circle
                              className={`h-2.5 w-2.5 fill-current ${
                                emp.availabilityStatus === "available"
                                  ? "text-emerald-500"
                                  : emp.availabilityStatus === "on_break"
                                    ? "text-amber-500"
                                    : "text-slate-400"
                              }`}
                            />
                            {emp.availabilityStatus.replace("_", " ")}
                          </span>
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="font-medium">{emp.stats.callsToday} calls today</div>
                          <div className="text-muted-foreground">
                            {formatTalk(emp.stats.talkSecondsToday)} • {emp.stats.callsTotal} total
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="flex items-center gap-1">
                            <Coins className="h-3.5 w-3.5 text-amber-500" />
                            <span>
                              {emp.stats.creditsUsedToday} / {emp.dailyCreditLimit > 0 ? emp.dailyCreditLimit : "∞"}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Switch
                            checked={emp.isActive}
                            onCheckedChange={(checked) =>
                              toggleActiveMutation.mutate({ id: emp.id, isActive: checked })
                            }
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button size="icon" variant="ghost" onClick={() => openEdit(emp)} title="Edit Employee">
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              className="text-destructive hover:bg-destructive/10"
                              onClick={() => {
                                if (confirm(`Remove employee ${emp.name}?`)) {
                                  deleteMutation.mutate(emp.id);
                                }
                              }}
                              title="Delete Employee"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add / Edit Employee Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit Employee: ${editing.name}` : "Create New Employee"}</DialogTitle>
            <DialogDescription>
              Assign a role preset or customize exact permissions for this team member.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5 py-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>Full Name</Label>
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Amit Kumar" />
              </div>
              <div className="space-y-1.5">
                <Label>Login Email</Label>
                <Input
                  type="email"
                  value={email}
                  disabled={Boolean(editing)}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="amit@yourcompany.com"
                />
              </div>
              <div className="space-y-1.5">
                <Label>{editing ? "New Password (leave blank to keep)" : "Login Password (min 6 chars)"}</Label>
                <Input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Phone / Extension (Optional)</Label>
                <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+919876543210" />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Daily Credit Limit (0 = Unlimited)</Label>
              <Input
                type="number"
                min="0"
                step="1"
                value={dailyCreditLimit}
                onChange={(e) => setDailyCreditLimit(e.target.value)}
                placeholder="0"
              />
              <p className="text-[11px] text-muted-foreground">
                Automatically pauses this employee's dialer once they use this many credits in a single day.
              </p>
            </div>

            {/* Role Presets */}
            <div className="space-y-2">
              <Label>Quick Role Presets</Label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {Object.entries(PRESETS).map(([key, preset]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => applyPreset(key)}
                    className={`px-3 py-2 rounded-lg border text-xs font-medium text-left transition-all ${
                      rolePreset === key
                        ? "border-indigo-500 bg-indigo-500/10 text-indigo-600 dark:text-indigo-300"
                        : "border-border hover:bg-muted/50"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Granular Permission Switches */}
            <div className="space-y-2">
              <Label>Granular Permissions</Label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {PERMISSION_META.map((perm) => (
                  <div
                    key={perm.key}
                    className="flex items-center justify-between gap-3 rounded-lg border p-2.5 bg-muted/20"
                  >
                    <div>
                      <div className="text-xs font-semibold">{perm.label}</div>
                      <div className="text-[11px] text-muted-foreground">{perm.desc}</div>
                    </div>
                    <Switch
                      checked={Boolean(permissions[perm.key])}
                      onCheckedChange={(checked) => {
                        setRolePreset("custom");
                        setPermissions((prev) => ({ ...prev, [perm.key]: checked }));
                      }}
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => saveMutation.mutate()}
              disabled={saveMutation.isPending || !name.trim() || (!editing && (!email.trim() || password.length < 6))}
              className="bg-indigo-600 hover:bg-indigo-700 text-white"
            >
              {saveMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {editing ? "Save Changes" : "Create Employee"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
