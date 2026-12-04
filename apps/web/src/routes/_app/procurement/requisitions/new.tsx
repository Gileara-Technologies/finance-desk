import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Card } from "@/components/ui/card";
import { RequisitionForm } from "@/components/procurement/RequisitionForm";

export const Route = createFileRoute("/_app/procurement/requisitions/new")({ component: NewRequisition });

function NewRequisition() {
  const navigate = useNavigate();
  return (
    <div className="mx-auto max-w-3xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold">Raise a requisition</h1>
      <p className="mt-1 text-sm text-muted">Say what is needed. Your line manager approves it, then the Procurement team gets the quotes, tender or proposals and raises the order.</p>
      <Card className="mt-6 p-5">
        <RequisitionForm onSaved={(r) => navigate({ to: "/procurement/requisitions/$id", params: { id: r.id } })} />
      </Card>
    </div>
  );
}
