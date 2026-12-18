"""
Core data broker removal engine adapted from gary23w/f-ck_data_brokers.
Handles jurisdiction-specific statutory letters, excuse classification,
rebuttal drafting, and quiet-broker follow-up notices.
"""

from datetime import datetime, timedelta, timezone
import hashlib
import re

JURISDICTIONS: dict[str, dict] = {
    "US-CA": {
        "law_name": "California Consumer Privacy Act (CCPA / CPRA)",
        "citation": "Cal. Civ. Code § 1798.105 & § 1798.120",
        "statutory_days": 45,
        "regulator_name": "California Privacy Protection Agency (CPPA)",
        "regulator_url": "https://cppa.ca.gov/webapplications/complaint",
        "id_rule": "Under 11 CCR § 7060, businesses may not demand government photo ID when existing contact data suffices.",
    },
    "EU": {
        "law_name": "General Data Protection Regulation (GDPR)",
        "citation": "Regulation (EU) 2016/679, Articles 17 & 21",
        "statutory_days": 30,
        "regulator_name": "EU Supervisory Authority (EDPB Directory)",
        "regulator_url": "https://www.edpb.europa.eu/about-edpb/about-edpb/members_en",
        "id_rule": "Under GDPR Art. 5(1)(c) and Art. 12(6), disproportionate ID copies may not be demanded.",
    },
    "UK": {
        "law_name": "UK GDPR & Data Protection Act 2018",
        "citation": "UK GDPR Articles 17 & 21",
        "statutory_days": 30,
        "regulator_name": "Information Commissioner's Office (ICO)",
        "regulator_url": "https://ico.org.uk/make-a-complaint/data-protection-complaints/",
        "id_rule": "ICO guidance bars disproportionate identity document demands when email verification confirms the requester.",
    },
    "US-TX": {
        "law_name": "Texas Data Privacy and Security Act (TDPSA)",
        "citation": "Tex. Bus. & Com. Code Ch. 541",
        "statutory_days": 45,
        "regulator_name": "Texas Attorney General Consumer Protection Division",
        "regulator_url": "https://www.texasattorneygeneral.gov/consumer-protection/file-consumer-complaint",
        "id_rule": "Controllers must use commercially reasonable authentication without demanding excessive new PII.",
    },
    "US-OR": {
        "law_name": "Oregon Consumer Privacy Act (OCPA)",
        "citation": "ORS 646A.570–646A.589",
        "statutory_days": 45,
        "regulator_name": "Oregon Department of Justice",
        "regulator_url": "https://www.doj.state.or.us/consumer-protection/",
        "id_rule": "Oregon law bars obstructive verification hurdles for consumer deletion requests.",
    },
    "US-VA": {
        "law_name": "Virginia Consumer Data Protection Act (VCDPA)",
        "citation": "Va. Code Ann. § 59.1-577",
        "statutory_days": 45,
        "regulator_name": "Virginia Office of the Attorney General",
        "regulator_url": "https://www.oag.state.va.us/consumer-protection/",
        "id_rule": "Controllers may not require account creation or excessive ID documentation.",
    },
    "CA": {
        "law_name": "PIPEDA",
        "citation": "PIPEDA Schedule 1, Principles 4.3 & 4.9",
        "statutory_days": 30,
        "regulator_name": "Office of the Privacy Commissioner of Canada (OPC)",
        "regulator_url": "https://www.priv.gc.ca/en/report-a-concern/",
        "id_rule": "Organizations must honor consent withdrawal without unreasonable ID barriers.",
    },
    "BR": {
        "law_name": "Lei Geral de Proteção de Dados (LGPD)",
        "citation": "Law No. 13.709/2018, Article 18",
        "statutory_days": 15,
        "regulator_name": "ANPD",
        "regulator_url": "https://www.gov.br/anpd/pt-br/canais_atendimento",
        "id_rule": "LGPD Art. 18 guarantees prompt deletion and revocation of consent without abusive friction.",
    },
}

DEFAULT_BROKERS = [
    ("acxiom", "Acxiom LLC", "privacy@acxiom.com", "https://www.acxiom.com/about-us/privacy/us-privacy-request/", "Consumer Marketing", ["CA CPPA", "TX Registry", "OR Registry", "VT Registry"], "Medium"),
    ("lexisnexis", "LexisNexis Risk Solutions", "privacy.information.mgr@lexisnexisrisk.com", "https://optout.lexisnexis.com/", "Risk & Background", ["CA CPPA", "TX Registry", "OR Registry", "VT Registry"], "High"),
    ("spokeo", "Spokeo Inc.", "privacy@spokeo.com", "https://www.spokeo.com/optout", "People Search", ["CA CPPA", "TX Registry", "OR Registry", "VT Registry"], "Low"),
    ("whitepages", "Whitepages Inc.", "privacy@whitepages.com", "https://www.whitepages.com/suppression-requests", "People Search", ["CA CPPA", "TX Registry", "OR Registry", "VT Registry"], "Medium"),
    ("beenverified", "BeenVerified (The Control Group)", "privacy@beenverified.com", "https://www.beenverified.com/app/optout/search", "People Search", ["CA CPPA", "TX Registry", "OR Registry", "VT Registry"], "Low"),
    ("intelius", "PeopleConnect / Intelius", "privacy@peopleconnect.us", "https://suppression.peopleconnect.us/", "People Search", ["CA CPPA", "TX Registry", "OR Registry", "VT Registry"], "Medium"),
    ("epsilon", "Epsilon Data Management", "optout@epsilon.com", "https://legal.epsilon.com/us/consumer-privacy-request", "Consumer Marketing", ["CA CPPA", "TX Registry", "OR Registry", "VT Registry"], "Low"),
    ("liveramp", "LiveRamp Holdings", "privacy@liveramp.com", "https://yourrights.liveramp.com/home", "Identity Graph", ["CA CPPA", "TX Registry", "OR Registry", "VT Registry"], "Low"),
    ("zoominfo", "ZoomInfo Technologies", "privacy@zoominfo.com", "https://privacyrequest.zoominfo.com/remove/verify", "B2B Intelligence", ["CA CPPA", "TX Registry", "OR Registry", "VT Registry"], "Medium"),
    ("radaris", "Radaris America", "privacy@radaris.com", "https://radaris.com/control/privacy", "People Search", ["CA CPPA", "VT Registry"], "High"),
]


def generate_reference_id(member_id: str, broker_id: str) -> str:
    now = datetime.now(timezone.utc)
    digest = hashlib.sha256(f"{member_id}:{broker_id}:{now.timestamp()}".encode()).hexdigest()[:6].upper()
    return f"BS-{now.year}-{digest}"


def compute_deadline(sent_at: datetime, jurisdiction: str) -> datetime:
    days = JURISDICTIONS.get(jurisdiction, JURISDICTIONS["US-CA"])["statutory_days"]
    return sent_at + timedelta(days=days)


def build_deletion_letter(member, broker, reference_id: str) -> tuple[str, str]:
    spec = JURISDICTIONS.get(member.jurisdiction, JURISDICTIONS["US-CA"])
    location = ", ".join(p for p in [member.city, member.region] if p)
    aliases = f"\n- Previous / Alternate Names: {', '.join(member.aliases)}" if member.aliases else ""
    subject = f"Formal Data Deletion & Opt-Out Request [{reference_id}] — {spec['law_name']}"
    body = (
        f"To the Privacy Compliance Officer at {broker.name},\n\n"
        f"Reference Number: {reference_id}\n"
        f"Applicable Law: {spec['law_name']} ({spec['citation']})\n\n"
        "I am writing to formally exercise my statutory rights to:\n"
        "1. Delete all personal information you have collected, inferred, purchased, or maintain about me.\n"
        "2. Opt out permanently from the sale, sharing, and behavioral profiling of my personal data.\n"
        "3. Retain my record solely on an internal suppression list to prevent re-ingestion.\n\n"
        "Minimal Identifying Details:\n"
        f"- Full Name: {member.full_name}\n"
        f"- Email Address: {member.privacy_email}"
        f"{f'\n- Location: {location}' if location else ''}"
        f"{aliases}\n\n"
        f"{spec['id_rule']}\n\n"
        f"Please confirm completion quoting Reference Number {reference_id} within {spec['statutory_days']} days. "
        f"Unlawful delay will be escalated to the {spec['regulator_name']}.\n\n"
        f"Sincerely,\n{member.full_name}"
    )
    return subject, body


def build_chase_letter(member, broker, request_obj, final_notice: bool) -> tuple[str, str]:
    spec = JURISDICTIONS.get(member.jurisdiction, JURISDICTIONS["US-CA"])
    sent_date = request_obj.sent_at.strftime("%Y-%m-%d") if request_obj.sent_at else "previously"
    if final_notice:
        subject = f"FINAL NOTICE BEFORE REGULATOR COMPLAINT [{request_obj.reference_id}]"
        body = (
            f"To the Privacy Officer / General Counsel at {broker.name},\n\n"
            f"Reference Number: {request_obj.reference_id} | Original Date: {sent_date}\n\n"
            f"Your organization has exceeded the statutory {spec['statutory_days']}-day window under {spec['citation']}.\n"
            f"If written confirmation of deletion is not received within 7 days, the full audit trail will be submitted "
            f"to the {spec['regulator_name']} ({spec['regulator_url']}).\n\n"
            f"Sincerely,\n{member.full_name}"
        )
    else:
        subject = f"Follow-Up: Pending Data Deletion Request [{request_obj.reference_id}]"
        body = (
            f"To the Privacy Team at {broker.name},\n\n"
            f"Following up on deletion request {request_obj.reference_id} submitted on {sent_date} under {spec['citation']}.\n"
            f"Please reply with written confirmation of deletion and suppression.\n\n"
            f"Sincerely,\n{member.full_name}"
        )
    return subject, body


def classify_broker_reply(reply_text: str, member, broker, reference_id: str) -> dict:
    spec = JURISDICTIONS.get(member.jurisdiction, JURISDICTIONS["US-CA"])
    norm = reply_text.lower()
    ticket_match = re.search(
        r"(?:ticket|case|request|reference|ref|confirmation)\s*(?:number|no\.?|id|#)?\s*[:#-]?\s*([A-Z0-9]{2,}(?:-[A-Z0-9]{2,})+|[A-Z0-9]{5,})",
        reply_text,
        re.IGNORECASE,
    )
    ticket_id = ticket_match.group(1) if ticket_match else None

    if re.search(r"(has been (deleted|removed|suppressed|erased|completed)|completed your (deletion|opt-out|removal)|permanently suppressed)", norm):
        excuse_type, label, status = "compliance_confirmed", "Compliance Confirmed", "confirmed_removed"
        explanation = "Broker confirmed personal data deletion and suppression."
        rebuttal = f"Thank you for confirming deletion under Reference {reference_id}."
    elif re.search(r"(government[- ]issued|photo id|driver'?s license|passport|utility bill|upload (a copy|your id))", norm):
        excuse_type, label, status = "id_verification_stall", "Unnecessary ID Demand", "rebuttal_needed"
        explanation = "Stall tactic requesting disproportionate government photo ID."
        rebuttal = (
            f"To {broker.name} Privacy Team (Ref: {reference_id}),\n\n"
            f"{spec['id_rule']} You are already corresponding with the exact email address ({member.privacy_email}) "
            f"subject to deletion. Complete suppression immediately under {spec['citation']} or confirm refusal in writing "
            f"for submission to {spec['regulator_name']}.\n\nSincerely,\n{member.full_name}"
        )
    elif re.search(r"(online portal|web ?form|visit our website|cannot process (requests )?(by|via) email)", norm):
        excuse_type, label, status = "web_form_deflection", "Web Form Deflection", "rebuttal_needed"
        explanation = "Attempting to deflect written email requests onto a third-party web portal."
        rebuttal = (
            f"To {broker.name} Privacy Team (Ref: {reference_id}),\n\n"
            f"Under {spec['law_name']} ({spec['citation']}), consumers may submit valid written requests directly to your "
            f"designated privacy address ({broker.privacy_email}) without creating portal accounts.\n\nSincerely,\n{member.full_name}"
        )
    elif re.search(r"(legitimate interest|public record|exempt|fcra|glba|decline your request|unable to delete)", norm):
        excuse_type, label, status = "legitimate_interest_refusal", "Exemption / Refusal Claim", "rebuttal_needed"
        explanation = "Broker is citing an exemption to refuse erasure."
        rebuttal = (
            f"To {broker.name} Privacy Team (Ref: {reference_id}),\n\n"
            f"I contest this blanket refusal under {spec['citation']}. Delete and suppress all non-exempt commercial marketing "
            f"records immediately and cite the specific statutory clause for any retained subset.\n\nSincerely,\n{member.full_name}"
        )
    elif re.search(r"(could not locate|no records? found|unable to find|not in our database)", norm):
        excuse_type, label, status = "no_record_found", "No Record Claimed", "rebuttal_needed"
        explanation = "Broker claims no profile was found; request permanent suppression entry anyway."
        rebuttal = (
            f"To {broker.name} Privacy Team (Ref: {reference_id}),\n\n"
            f"Please confirm that {member.full_name} ({member.privacy_email}) has been added to your permanent suppression "
            f"list to prevent future upstream re-ingestion.\n\nSincerely,\n{member.full_name}"
        )
    elif re.search(r"(we have received|thank you for contacting|auto-?reply|ticket|in queue)", norm):
        excuse_type, label, status = "auto_acknowledgement", "Acknowledgement Received", "acknowledged"
        explanation = "Intake acknowledgement logged; statutory clock continues."
        rebuttal = f"Acknowledged receipt of Reference {reference_id}. Please confirm deletion within {spec['statutory_days']} days."
    else:
        excuse_type, label, status = "needs_manual_review", "Needs Manual Review", "rebuttal_needed"
        explanation = "Response did not match standard templates; manual statutory follow-up recommended."
        rebuttal = f"Please confirm written deletion and suppression for Reference {reference_id} under {spec['citation']}."

    return {
        "excuseType": excuse_type,
        "label": label,
        "plainExplanation": explanation,
        "recommendedStatus": status,
        "extractedTicketId": ticket_id,
        "rebuttalSubject": f"Re: Formal Data Deletion Request [{reference_id}] — Statutory Rebuttal",
        "rebuttalBody": rebuttal,
        "regulatorName": spec["regulator_name"],
        "regulatorUrl": spec["regulator_url"],
    }
