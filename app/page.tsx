import { Suspense } from "react";
import SearchApp from "@/components/SearchApp";

export default function Home() {
  return (
    <Suspense fallback={null}>
      <SearchApp />
    </Suspense>
  );
}
