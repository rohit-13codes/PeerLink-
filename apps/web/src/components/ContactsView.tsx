import type { ContactDTO } from '@peerlink/shared-types';
import { ShieldCheck, Users } from 'lucide-react';
import { formatFingerprintShort } from '../services/identityKeys';

interface ContactsViewProps {
  contacts: ContactDTO[];
}

export function ContactsView({ contacts }: ContactsViewProps) {
  return (
    <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Users className="h-4 w-4 text-[#3B82F6]" />
          <h3 className="text-base font-semibold">Trusted Contacts ({contacts.length})</h3>
        </div>
      </div>

      {contacts.length === 0 ? (
        <p className="text-sm text-[#9CA3AF]">
          No contacts yet. Create or accept an invitation in <span className="text-[#F9FAFB]">My Peer ID</span> to pair with another user.
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {contacts.map((contact) => (
            <div
              key={contact.id}
              className="rounded-lg border border-[#1F2937] bg-[#0B1120] p-4 space-y-2"
            >
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#F9FAFB]">{contact.displayName}</span>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#34D399]/15 px-2 py-0.5 text-[11px] text-[#34D399]">
                  <ShieldCheck className="h-3 w-3" />
                  {contact.trustState}
                </span>
              </div>
              <p className="font-mono text-xs text-[#3B82F6]">{contact.peerId}</p>
              <p className="font-mono text-[11px] text-[#9CA3AF]">
                Key: {formatFingerprintShort(contact.keyFingerprint)}
              </p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
