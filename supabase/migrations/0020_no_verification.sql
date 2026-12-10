-- D-53 (owner 10 Dec 2026): no admin verification of APC / CA cert / KKM / SSM.
-- Numbers are self-declared enquiry data, passed to job providers; providers check registers themselves.
-- Close any pending queue rows, keep the number the member gave, clear 'pending' status.
update profiles p set apc_no = coalesce(p.apc_no, v.number),
       apc_expiry = coalesce(p.apc_expiry, v.expiry), updated_at = now()
  from verifications v where v.profile_id = p.id and v.kind = 'apc' and v.status = 'pending';
update profiles p set ca_cert_no = coalesce(p.ca_cert_no, v.number), updated_at = now()
  from verifications v where v.profile_id = p.id and v.kind = 'ca_cert' and v.status = 'pending';
update orgs o set ssm_no = coalesce(o.ssm_no, v.number), updated_at = now()
  from verifications v where v.org_id = o.id and v.kind = 'ssm' and v.status = 'pending';
update orgs o set kkm_reg_no = coalesce(o.kkm_reg_no, v.number), updated_at = now()
  from verifications v where v.org_id = o.id and v.kind = 'kkm_reg' and v.status = 'pending';
update verifications set status = 'expired', decided_at = now() where status = 'pending';
update profiles set verification_status = 'unverified' where verification_status = 'pending';
update orgs set verification_status = 'unverified' where verification_status = 'pending';
