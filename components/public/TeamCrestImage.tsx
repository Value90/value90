"use client";

import Image from "next/image";
import { useState } from "react";
import TeamCrest from "@/components/public/TeamCrest";

export default function TeamCrestImage({ name, shortName, imageUrl, isNational, size = 112 }: {
  name: string; shortName?: string; imageUrl?: string; isNational?: boolean; size?: number;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!imageUrl || failedUrl === imageUrl) return <TeamCrest name={name} shortName={shortName} isNational={isNational} size={size} />;
  return <Image src={imageUrl} alt={`Escudo de ${name}`} width={size} height={size} unoptimized
    onError={() => setFailedUrl(imageUrl)} className="shrink-0 object-contain" />;
}
