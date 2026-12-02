-- Panelden kalıcı silme (KVKK talebi dahil) için olay türü. Meta yalnızca kaynak ve
-- kaldırılan kapak sayısı gibi kişisel olmayan alanları taşır; gönderim kimliği veya token yazılmaz.
ALTER TYPE "public"."event_type" ADD VALUE 'submission_deleted';
