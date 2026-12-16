import { Search } from "lucide-react";

type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
};

export default function SearchField({ label, value, onChange, placeholder }: Props) {
  return (
    <label className="search-field">
      <Search size={16} aria-hidden="true" />
      <span className="sr-only">{label}</span>
      <input
        type="text"
        value={value}
        onChange={event => onChange(event.target.value)}
        placeholder={placeholder}
      />
    </label>
  );
}
