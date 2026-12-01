import Link from "next/link";

export const metadata = { title: "Settings" };

const LINKS = [
  { href: "/family", label: "Family", description: "Who’s in the family and who’s invited." },
  { href: "/account", label: "My account", description: "Your name, email and sign out." },
];

export default function SettingsPage() {
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <ul className="space-y-3">
        {LINKS.map((link) => (
          <li key={link.href}>
            <Link href={link.href} className="card block min-h-11 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-500">
              <span className="block font-semibold">{link.label}</span>
              <span className="mt-1 block text-sm text-stone-600">{link.description}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
