import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { usePersonTraining } from "@/lib/hr";
import { BookingList, CertificateList, ComplianceList, NeedList } from "./TrainingParts";

/** Training on an employee's record, for the person, their managers and HR. */
export function PersonTraining({ employeeId }: { employeeId: string }) {
  const { data } = usePersonTraining(employeeId);
  if (!data) return null;
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Training</CardTitle>
      </CardHeader>
      {data.mandatory.length > 0 && (
        <>
          <p className="px-5 pt-3 text-sm font-medium">Must hold</p>
          <ComplianceList rows={data.mandatory} empty="" />
        </>
      )}
      <p className="border-t border-border px-5 pt-3 text-sm font-medium">Needs</p>
      <NeedList needs={data.needs} empty="No training needs." />
      <p className="border-t border-border px-5 pt-3 text-sm font-medium">Sessions</p>
      <BookingList bookings={data.bookings} empty="No sessions." />
      <p className="border-t border-border px-5 pt-3 text-sm font-medium">Certificates</p>
      <CertificateList certificates={data.certificates} empty="No certificates on file." />
    </Card>
  );
}
