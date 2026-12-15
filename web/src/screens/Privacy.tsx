import { useState } from "react";
import { api, BOT } from "../api";
import { Notice } from "../ui";
import type { Session } from "../App";

// Summary of docs/privacy-notice.en.md + .ms.md (PDPA 2010 s.7, bilingual per s.7(3)).
export default function Privacy({ s }: { s: Session }) {
  const [lang, setLang] = useState<"en" | "ms">("en");
  const [msg, setMsg] = useState("");
  const [confirm, setConfirm] = useState(false);
  const download = async () => {
    const data = await api("/me/export");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    a.download = "jomlocum-my-data.json"; a.click();
  };
  const del = async () => { await api("/me", { method: "DELETE" }); s.signOut(); setMsg("Your account was deleted."); };

  return (
    <article className="card prose">
      <div className="row chips"><button className={`chip ${lang === "en" ? "on" : ""}`} onClick={() => setLang("en")}>English</button><button className={`chip ${lang === "ms" ? "on" : ""}`} onClick={() => setLang("ms")}>Bahasa Melayu</button></div>
      {lang === "en" ? <>
        <h2>Privacy notice</h2>
        <p><b>Who we are.</b> LocumJom and the Telegram group GP LocumJom (@malaysiaGP) are run by Simple Complex Ventures, Malaysia.</p>
        <p><b>What we collect.</b> Your Telegram ID and username, the profile details you give (full name, roles and years of experience, current workplace, phone, email, state, professional registration numbers such as your MMC number), your posts, applications, reviews and alerts.</p>
        <p><b>Why.</b> To run the job board: publish listings, match and alert you, pass applications between clinics and locums and keep the community safe. With your separate consent only: news about medical events and offers, and sharing your name, role and area (never your phone) with medical suppliers and event organisers.</p>
        <p><b>Who sees what.</b> Public cards show the clinic, area, dates, rate and contact name. Your phone is shared only with the other party after an application is accepted. Service providers that process data for us: Supabase (database, Singapore), Telegram (messaging), Anthropic (automated checking of listing text, with phone numbers and names removed first).</p>
        <p><b>Your rights.</b> Access, correct, download or delete your data at any time (this page or /privacy in the bot). Withdraw optional consents any time. We answer requests within 21 days. Contact: @{BOT} or the group admin.</p>
        <p><b>Your responsibility.</b> Listings, profiles and registration numbers (MMC, APC, SSM, KKM) come from members and are not checked by LocumJom. Before any engagement, the job provider must verify the applicant's registration and suitability, and the applicant must check the job and the clinic. LocumJom is a notice board only and is not liable for wrong, misleading or false information from users, applicants or job providers, or for any arrangement between them.</p>
        <p><b>Reports and community notices.</b> Job providers and applicants can report each other through the bot. Admins review the report, the reported member can reply within 24 hours, and a confirmed breach may lead to a ban or restriction. The member's name, the reason and the job reference may then be published as a community notice in the group's Feedback &amp; Support topic for 12 months, so other members can take care (legal basis: legitimate interest in member safety; reports are never published without admin confirmation). Notices contain no phone numbers or patient data. To appeal or request removal, send /feedback.</p>
        <p><b>We never</b> collect patient data, sell your data, or show your phone number publicly.</p>
      </> : <>
        <h2>Notis privasi</h2>
        <p><b>Siapa kami.</b> LocumJom dan kumpulan Telegram GP LocumJom (@malaysiaGP) dikendalikan oleh Simple Complex Ventures, Malaysia.</p>
        <p><b>Apa yang kami kumpul.</b> ID dan nama pengguna Telegram anda, butiran profil yang anda berikan (peranan, nama, telefon, negeri, nombor pendaftaran profesional), siaran, permohonan, ulasan dan amaran anda.</p>
        <p><b>Mengapa.</b> Untuk menjalankan papan kerja: menyiarkan iklan, memadankan dan memaklumkan anda, menghantar permohonan antara klinik dan locum dan menjaga keselamatan komuniti. Dengan persetujuan berasingan sahaja: berita acara dan tawaran perubatan, dan perkongsian nama, peranan dan kawasan anda (bukan telefon) dengan pembekal dan penganjur acara perubatan.</p>
        <p><b>Siapa melihat apa.</b> Kad awam menunjukkan klinik, kawasan, tarikh, kadar dan nama untuk dihubungi. Nombor telefon anda hanya dikongsi dengan pihak satu lagi selepas permohonan diterima. Pemproses data kami: Supabase (pangkalan data, Singapura), Telegram (pemesejan), Anthropic (semakan automatik teks iklan, selepas nombor telefon dan nama dibuang).</p>
        <p><b>Hak anda.</b> Akses, betulkan, muat turun atau padam data anda pada bila-bila masa (halaman ini atau /privacy dalam bot). Tarik balik persetujuan pilihan pada bila-bila masa. Kami menjawab permintaan dalam masa 21 hari. Hubungi: @{BOT} atau admin kumpulan.</p>
        <p><b>Tanggungjawab anda.</b> Iklan, profil dan nombor pendaftaran (MMC, APC, SSM, KKM) diberikan oleh ahli dan tidak disemak oleh LocumJom. Sebelum sebarang urusan, pemberi kerja mesti menyemak pendaftaran dan kesesuaian pemohon, dan pemohon mesti menyemak kerja dan klinik tersebut. LocumJom hanyalah papan notis dan tidak bertanggungjawab atas maklumat yang salah, mengelirukan atau palsu daripada pengguna, pemohon atau pemberi kerja, atau atas sebarang urusan antara mereka.</p>
        <p><b>Laporan dan notis komuniti.</b> Pemberi kerja dan pemohon boleh melaporkan satu sama lain melalui bot. Admin menyemak laporan, ahli yang dilaporkan boleh membalas dalam 24 jam, dan pelanggaran yang disahkan boleh membawa kepada larangan atau sekatan. Nama ahli, sebab dan rujukan kerja kemudian boleh diterbitkan sebagai notis komuniti dalam topik Feedback &amp; Support selama 12 bulan supaya ahli lain berwaspada (asas sah: kepentingan sah untuk keselamatan ahli; laporan tidak diterbitkan tanpa pengesahan admin). Notis tidak mengandungi nombor telefon atau data pesakit. Untuk rayuan atau pemadaman, hantar /feedback.</p>
        <p><b>Kami tidak sekali-kali</b> mengumpul data pesakit, menjual data anda, atau memaparkan nombor telefon anda kepada umum.</p>
      </>}
      <p className="small muted">Version 2026-12-v4 · Full text: docs/privacy-notice.en.md / .ms.md</p>
      {msg && <Notice kind="ok">{msg}</Notice>}
      {s.me && <div className="actions">
        <button className="btn ghost" onClick={download}>⬇️ Download my data</button>
        {!confirm ? <button className="btn danger" onClick={() => setConfirm(true)}>Delete my account</button>
          : <button className="btn danger" onClick={del}>Yes, permanently delete</button>}
      </div>}
    </article>
  );
}
