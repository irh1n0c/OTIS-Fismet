import React, { useState, useEffect } from 'react';

import {
  subirReporte,
  obtenerBloquesRecientes,
  anadirImagenesReporte,
  crearNuevoBloque,
  actualizarBloque,
  eliminarBloque,
  actualizarEquipo,
  buscarEquipoPorCodigo,
  eliminarEquipo,
  type IBloque
} from '../services/api';
import imageCompression from 'browser-image-compression';
import { useAuth } from '@/contexts/AuthContext';
import { isHeicImage, normalizeImageFile, getAnioActual, formatearCodigoEquipo, extraerCodigoBase } from '@/lib/utils';

// --- UI IMPORTS (SHADCN & LUCIDE) ---
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";
import {
  Camera,
  Image as ImageIcon,
  Loader2,
  AlertCircle,
  CheckCircle2,
  X,
  UploadCloud,
  MapPin,
  User,
  Trash2,
  MoreVertical,
  Pencil,
  Search,
  Eraser
} from "lucide-react";

// --- INTERFACES ---
interface ISelectedBlock {
  _id: string;
  departamento: string;
  nombreCliente: string;
  reportesCount?: number;
}

const sanitizeBlockField = (str: string): string => {
  return str
    .replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
};

interface IEquipoData {
  _id: string;
  codigoEquipo: string;
  metrologo: string;
  observaciones?: string;
}

interface IBloqueData {
  _id: string;
  nombreCliente: string;
  departamento: string;
}

export const FormularioEnvio: React.FC = () => {
  const { user } = useAuth();

  // --- ESTADOS VISTA 1: SELECCIÓN DE BLOQUE ---
  const [selectedBlock, setSelectedBlock] = useState<ISelectedBlock | null>(null);
  const [existingBlocks, setExistingBlocks] = useState<IBloque[]>([]);
  const [isLoadingBlocks, setIsLoadingBlocks] = useState(true);

  // --- ESTADOS VISTA 2: GESTIÓN DE EQUIPO (LÓGICA EDITAREQUIPOS) ---
  const anioActual = getAnioActual();
  const [codigoEquipo, setCodigoEquipo] = useState('');
  const [metrologo, setMetrologo] = useState('');
  const [observaciones, setObservaciones] = useState('');

  const [bloqueData, setBloqueData] = useState<IBloqueData | null>(null);
  const [equipoData, setEquipoData] = useState<IEquipoData | null>(null);

  const [isUpdateMode, setIsUpdateMode] = useState(false);
  const [loading, setLoading] = useState(false);
  const [isSearching, setIsSearching] = useState(false);

  const [imagenes, setImagenes] = useState<FileList | null>(null);
  const [imagenesPreview, setImagenesPreview] = useState<string[]>([]);

  const [imagenesActuales, setImagenesActuales] = useState<Array<{ url: string, public_id: string }>>([]);
  const [imagenesAEliminar, setImagenesAEliminar] = useState<string[]>([]);

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // --- ESTADOS EDITAR / ELIMINAR BLOQUE ---
  const [isEditBlockOpen, setIsEditBlockOpen] = useState(false);
  const [editDepartamento, setEditDepartamento] = useState('');
  const [editNombreCliente, setEditNombreCliente] = useState('');
  const [editBlockError, setEditBlockError] = useState<string | null>(null);
  const [isUpdatingBlock, setIsUpdatingBlock] = useState(false);
  const [isDeleteBlockOpen, setIsDeleteBlockOpen] = useState(false);
  const [isDeletingBlock, setIsDeletingBlock] = useState(false);

  // --- EFECTO: inicializar metrólogo con el usuario actual ---
  useEffect(() => {
    if (user?.name) {
      setMetrologo(valorActual => valorActual || user.name);
    }
  }, [user?.name]);

  // --- EFECTO: cargar bloques recientes para la droplist (últimos 10 creados o actualizados) ---
  useEffect(() => {
    const loadExistingBlocks = async () => {
      try {
        setIsLoadingBlocks(true);
        const response = await obtenerBloquesRecientes(10);
        setExistingBlocks(response.slice(0, 10));
      } catch (err: any) {
        setError((err as Error).message || 'Error al cargar los bloques existentes.');
      } finally {
        setIsLoadingBlocks(false);
      }
    };
    loadExistingBlocks();
  }, []);

  // --- EFECTO: limpiar object URLs al desmontar ---
  useEffect(() => {
    return () => {
      imagenesPreview.forEach(url => URL.revokeObjectURL(url));
    };
  }, [imagenesPreview]);

  /* ===============================
     LÓGICA VISTA 1: CREAR / SELECCIONAR BLOQUE
  ================================ */
  const handleCreateNewBlock = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    const rawDepartamento = (e.target as any).departamento.value;
    const rawNombreCliente = (e.target as any).nombreCliente.value;

    const newDepartamento = sanitizeBlockField(rawDepartamento);
    const newNombreCliente = sanitizeBlockField(rawNombreCliente);

    if (!newDepartamento || !newNombreCliente) {
      setError('El departamento y el nombre del cliente son obligatorios.');
      return;
    }
    setLoading(true);
    setError(null);

    try {
      const nuevoBloque = await crearNuevoBloque(newDepartamento, newNombreCliente);
      setExistingBlocks(prev => [nuevoBloque, ...prev.filter(b => b._id !== nuevoBloque._id)].slice(0, 10));
      setSelectedBlock({
        _id: nuevoBloque._id,
        departamento: nuevoBloque.departamento,
        nombreCliente: nuevoBloque.nombreCliente,
        reportesCount: nuevoBloque.reportes?.length || 0,
      });
      resetFormEquipo();
    } catch (err: any) {
      console.error(err);
      setError('Error al crear el bloque.');
    } finally {
      setLoading(false);
    }
  };

  const openEditBlockModal = () => {
    if (!selectedBlock) return;
    setEditDepartamento(selectedBlock.departamento);
    setEditNombreCliente(selectedBlock.nombreCliente);
    setEditBlockError(null);
    setIsEditBlockOpen(true);
  };

  const handleUpdateBlock = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedBlock) return;

    const newDepartamento = sanitizeBlockField(editDepartamento);
    const newNombreCliente = sanitizeBlockField(editNombreCliente);

    if (!newDepartamento || !newNombreCliente) {
      setEditBlockError('El lugar y el cliente son obligatorios.');
      return;
    }

    setIsUpdatingBlock(true);
    setEditBlockError(null);
    setError(null);

    try {
      const bloqueActualizado = await actualizarBloque(
        selectedBlock._id,
        newDepartamento,
        newNombreCliente
      );
      setSelectedBlock(prev => prev ? {
        ...prev,
        departamento: bloqueActualizado.departamento,
        nombreCliente: bloqueActualizado.nombreCliente,
        reportesCount: bloqueActualizado.reportes?.length ?? prev.reportesCount,
      } : null);
      setExistingBlocks(prev =>
        prev.map(b => b._id === bloqueActualizado._id ? bloqueActualizado : b)
      );
      setBloqueData(prev => prev && prev._id === bloqueActualizado._id ? {
        ...prev,
        departamento: bloqueActualizado.departamento,
        nombreCliente: bloqueActualizado.nombreCliente,
      } : prev);
      setIsEditBlockOpen(false);
      setSuccess('Bloque actualizado correctamente.');
    } catch (err: any) {
      const msg = err.response?.data?.msg || err.message || 'Error al actualizar el bloque.';
      setEditBlockError(msg);
    } finally {
      setIsUpdatingBlock(false);
    }
  };

  const handleDeleteBlock = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (!selectedBlock) return;

    const deletedId = selectedBlock._id;
    const deletedName = selectedBlock.nombreCliente;
    setIsDeletingBlock(true);
    setError(null);

    try {
      await eliminarBloque(deletedId);
      setIsDeleteBlockOpen(false);
      setExistingBlocks(prev => prev.filter(b => b._id !== deletedId));
      setSelectedBlock(null);
      resetFormEquipo();
      setSuccess(`Bloque "${deletedName}" eliminado correctamente.`);
      obtenerBloquesRecientes(10)
        .then(res => setExistingBlocks(res.slice(0, 10)))
        .catch(() => {});
    } catch (err: any) {
      const msg = err.response?.data?.msg || err.message || 'Error al eliminar el bloque.';
      setIsDeleteBlockOpen(false);
      setError(msg);
    } finally {
      setIsDeletingBlock(false);
    }
  };

  const changeBlock = async () => {
    setIsLoadingBlocks(true);
    try {
      const bloquesActualizados = await obtenerBloquesRecientes(10);
      setExistingBlocks(bloquesActualizados.slice(0, 10));
    } catch (err) {
      console.error("Error al refrescar bloques:", err);
    } finally {
      setIsLoadingBlocks(false);
      setSelectedBlock(null);
      resetFormEquipo();
    }
  };

  const resetFormEquipo = () => {
    setCodigoEquipo('');
    setMetrologo(user?.name || '');
    setObservaciones('');
    setBloqueData(null);
    setEquipoData(null);
    setIsUpdateMode(false);
    setImagenes(null);
    setImagenesPreview([]);
    setImagenesActuales([]);
    setImagenesAEliminar([]);
    setError(null);
    setSuccess(null);
  };

  /* ===============================
     LÓGICA VISTA 2: BÚSQUEDA Y EDICIÓN (OPTIMIZADA)
  ================================ */
  const buscarEquipo = async (codigo: string) => {
    const codigoLimpio = formatearCodigoEquipo(codigo, anioActual);
    if (!codigoLimpio) return;

    try {
      setIsSearching(true);
      setError(null);

      const { bloque, reporte } = await buscarEquipoPorCodigo(codigoLimpio);

      // Equipo encontrado -> Activar modo edición completa con los datos guardados en el servidor
      setIsUpdateMode(true);
      setBloqueData({
        _id: bloque._id,
        nombreCliente: bloque.nombreCliente,
        departamento: bloque.departamento
      });
      setEquipoData(reporte as IEquipoData);
      setCodigoEquipo(extraerCodigoBase(reporte.codigoEquipo, anioActual));
      setMetrologo(reporte.metrologo);
      setObservaciones(reporte.observaciones || '');
      setImagenesActuales(reporte.imagenesEquipo || []);
      setImagenesAEliminar([]);
    } catch {
      // Equipo no encontrado -> Modo nuevo equipo para este bloque
      setIsUpdateMode(false);
      setBloqueData(null);
      setEquipoData(null);
      setImagenesActuales([]);
      setImagenesAEliminar([]);
    } finally {
      setIsSearching(false);
    }
  };

  const handleCodigoEquipoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nuevoValor = e.target.value;
    setCodigoEquipo(nuevoValor);

    // Si borra el código, reseteamos a nuevo
    if (!nuevoValor.trim()) {
      setIsUpdateMode(false);
      setBloqueData(null);
      setEquipoData(null);
      setMetrologo(user?.name || '');
      setObservaciones('');
      setImagenesActuales([]);
      setImagenesAEliminar([]);
      setError(null);
      setSuccess(null);
    }
  };

  const handleBuscarClick = async () => {
    if (!codigoEquipo.trim()) {
      setError('Por favor ingrese un código de equipo para buscar.');
      return;
    }
    await buscarEquipo(codigoEquipo);
  };

  const handleCodigoBlur = async () => {
    // Si el usuario escribió un código y aún no está en modo edición con ese mismo código
    const codigoCompleto = formatearCodigoEquipo(codigoEquipo, anioActual);
    if (codigoCompleto && (!equipoData || equipoData.codigoEquipo !== codigoCompleto)) {
      await buscarEquipo(codigoCompleto);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;

    const filesFromInput = Array.from(e.target.files);
    setError(null);

    const options = {
      maxSizeMB: 1,
      maxWidthOrHeight: 1920,
      useWebWorker: true,
      fileType: 'image/jpeg',
    };

    try {
      const normalizedFiles = await Promise.all(filesFromInput.map(async (file) => {
        if (isHeicImage(file)) {
          const jpgFile = await normalizeImageFile(file);
          console.log(`HEIC/HEIF convertido: ${file.name} -> ${jpgFile.name}`);
          return jpgFile;
        }
        return file;
      }));

      const compressedFilesPromises = normalizedFiles.map(file => {
        console.log(`Original: ${file.name} (${(file.size / 1024 / 1024).toFixed(2)} MB)`);
        return imageCompression(file, options);
      });

      const compressedBlobs = await Promise.all(compressedFilesPromises);
      const newPreviews: string[] = [];
      const newFileList = new DataTransfer();

      if (imagenes) {
        for (const imagen of Array.from(imagenes)) {
          newFileList.items.add(imagen);
        }
      }

      compressedBlobs.forEach((blob, index) => {
        const originalFile = filesFromInput[index];
        const jpgFileName = originalFile.name.replace(/\.(heic|heif)$/i, '.jpg').replace(/\.[^/.]+$/, '.jpg');
        const compressedFile = new File([blob], jpgFileName, {
          type: 'image/jpeg',
          lastModified: Date.now(),
        });
        console.log(`Comprimido: ${compressedFile.name} (${(compressedFile.size / 1024 / 1024).toFixed(2)} MB)`);
        newFileList.items.add(compressedFile);
        newPreviews.push(URL.createObjectURL(blob));
      });

      setImagenes(newFileList.files);
      setImagenesPreview(prev => [...prev, ...newPreviews]);

    } catch (err: any) {
      console.error("Error detallado de compresión:", err);
      let errorMessage = 'Error al comprimir las imágenes.';
      if (err instanceof Error) {
        errorMessage = `Error: ${err.message}`;
      }
      setError(errorMessage);
    } finally {
      e.target.value = '';
    }
  };

  const removeNewImage = (index: number) => {
    if (imagenes) {
      const newFileList = new DataTransfer();
      const filesArray = Array.from(imagenes);
      URL.revokeObjectURL(imagenesPreview[index]);
      filesArray.splice(index, 1);
      filesArray.forEach(file => newFileList.items.add(file));
      setImagenes(newFileList.files);
      setImagenesPreview(prev => prev.filter((_, i) => i !== index));
    }
  };

  const toggleEliminarImagenActual = (publicId: string) => {
    setImagenesAEliminar(prev => {
      if (prev.includes(publicId)) {
        return prev.filter(id => id !== publicId);
      } else {
        return [...prev, publicId];
      }
    });
  };

  const handleEliminarReporte = async () => {
    const codigo = formatearCodigoEquipo(codigoEquipo, anioActual);
    if (!codigo) return;

    setLoading(true);
    setSuccess(null);
    setError(null);

    try {
      const { bloque, reporte } = await buscarEquipoPorCodigo(codigo);
      await eliminarEquipo(bloque._id, reporte._id);
      setSuccess(`Reporte del equipo "${codigo}" eliminado correctamente.`);
      resetFormEquipo();
      // Actualizar lista de bloques recientes
      obtenerBloquesRecientes(10).then(response => setExistingBlocks(response.slice(0, 10)));
    } catch (err: unknown) {
      const message =
        err && typeof err === "object" && "message" in err
          ? String((err as { message?: unknown }).message)
          : "No se pudo eliminar el reporte. Verifica el código e inténtalo nuevamente.";
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  /* ===============================
     GUARDAR CAMBIOS (NUEVO O ACTUALIZACIÓN)
  ================================ */
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!selectedBlock) {
      setError('No se ha seleccionado ningún bloque.');
      return;
    }

    const codigoActual = formatearCodigoEquipo(codigoEquipo, anioActual);
    if (!codigoActual) {
      setError('El código de equipo es obligatorio.');
      return;
    }

    try {
      setLoading(true);

      if (isUpdateMode && bloqueData && equipoData) {
        // ========== MODO EDICIÓN (Lógica de EditarEquipos) ==========
        const nuevoCodigo = codigoActual !== equipoData.codigoEquipo ? codigoActual : undefined;
        const datosActualizar = {
          codigoEquipo: nuevoCodigo,
          metrologo: metrologo !== equipoData.metrologo ? metrologo : undefined,
          observaciones: observaciones !== (equipoData.observaciones || '') ? observaciones : undefined,
        };

        const datosLimpios = Object.fromEntries(
          Object.entries(datosActualizar).filter(([_, v]) => v !== undefined)
        );

        const huboCambiosTexto = Object.keys(datosLimpios).length > 0;
        const huboCambiosImagenes = imagenesAEliminar.length > 0 || (imagenes && imagenes.length > 0);

        // 1. Actualizar campos de texto si cambiaron
        if (huboCambiosTexto) {
          await actualizarEquipo(bloqueData._id, equipoData._id, datosLimpios);
        }

        // 2. Gestionar imágenes (eliminar y/o agregar nuevas)
        if (huboCambiosImagenes) {
          const formDataImages = new FormData();

          imagenesAEliminar.forEach(publicId => {
            formDataImages.append("imagenesAEliminar", publicId);
          });

          if (imagenes && imagenes.length > 0) {
            for (let i = 0; i < imagenes.length; i++) {
              formDataImages.append("imagenesEquipo", imagenes[i]);
            }
          }

          formDataImages.append("codigoEquipo", nuevoCodigo || equipoData.codigoEquipo);

          await anadirImagenesReporte(formDataImages);
        }

        // Limpiar inputs de nuevas imágenes y marcas de eliminación
        setImagenes(null);
        setImagenesPreview([]);
        setImagenesAEliminar([]);

        // RECARGAR Y MOSTRAR EL ÚLTIMO ESTADO GUARDADO DEL EQUIPO
        const codigoFinal = nuevoCodigo || equipoData.codigoEquipo;
        await buscarEquipo(codigoFinal);

        setSuccess(
          huboCambiosTexto || huboCambiosImagenes
            ? `Equipo "${codigoFinal}" actualizado y guardado correctamente.`
            : "No hay cambios para guardar."
        );

        // Refrescar bloques recientes
        obtenerBloquesRecientes(10).then(response => {
          const recientes = response.slice(0, 10);
          setExistingBlocks(recientes);
          const actualizado = recientes.find(b => b._id === selectedBlock._id);
          if (actualizado) {
            setSelectedBlock(prev => prev ? {
              ...prev,
              reportesCount: actualizado.reportes?.length ?? prev.reportesCount,
            } : null);
          }
        });

      } else {
        // ========== MODO CREACIÓN NUEVO REPORTE ==========
        if (!imagenes || imagenes.length === 0) {
          setError('Debes seleccionar al menos una imagen para crear un nuevo reporte.');
          setLoading(false);
          return;
        }

        const metrologoAsignado = metrologo.trim() || user?.name || '';
        if (!metrologoAsignado) {
          setError('El nombre del metrólogo es obligatorio.');
          setLoading(false);
          return;
        }

        const formData = new FormData();
        for (let i = 0; i < imagenes.length; i++) {
          formData.append('imagenesEquipo', imagenes[i]);
        }
        formData.append('departamento', selectedBlock.departamento);
        formData.append('nombreCliente', selectedBlock.nombreCliente);
        formData.append('metrologo', metrologoAsignado);
        formData.append('codigoEquipo', codigoActual);
        formData.append('observaciones', observaciones);

        await subirReporte(formData);

        // Limpiar archivos locales recién subidos
        setImagenes(null);
        setImagenesPreview([]);
        setImagenesAEliminar([]);

        // RECARGAR Y MOSTRAR EL ÚLTIMO ESTADO GUARDADO DEL EQUIPO
        await buscarEquipo(codigoActual);

        setSuccess(`¡Reporte del equipo "${codigoActual}" guardado exitosamente!`);

        // Refrescar bloques recientes
        obtenerBloquesRecientes(10).then(response => {
          const recientes = response.slice(0, 10);
          setExistingBlocks(recientes);
          const actualizado = recientes.find(b => b._id === selectedBlock._id);
          if (actualizado) {
            setSelectedBlock(prev => prev ? {
              ...prev,
              reportesCount: actualizado.reportes?.length ?? prev.reportesCount,
            } : null);
          }
        });
      }
    } catch (err: any) {
      console.error("Error del servidor:", err);
      if (err.response && err.response.data && err.response.data.msg) {
        setError(err.response.data.msg);
      } else {
        setError(err.message || 'Ocurrió un error al procesar el equipo.');
      }
    } finally {
      setLoading(false);
    }
  };

  // ===================================================================
  // VISTA 1: SELECCIÓN DE BLOQUE
  // ===================================================================
  if (!selectedBlock) {
    return (
      <div className="w-full flex justify-center py-1 sm:py-4">
        <Card className="w-full max-w-xl shadow-sm sm:shadow-lg border-slate-200">
          <CardHeader className="px-3.5 py-4 sm:p-6 text-center">
            <CardTitle className="text-xl sm:text-2xl font-bold text-slate-800">Gestión de Reportes</CardTitle>
            <CardDescription className="text-xs sm:text-sm">Seleccione o cree un bloque de trabajo</CardDescription>
          </CardHeader>
          <CardContent className="px-3 pb-5 sm:px-6 sm:pb-6 space-y-4 sm:space-y-6">

            {/* Selector de Bloque Existente (limitado a los 10 últimos creados o actualizados) */}
            <div className="space-y-1.5 sm:space-y-2">
              <Label className="text-xs sm:text-sm font-medium">Seleccionar Bloque Existente</Label>
              <Select onValueChange={(bloqueId: string) => {
                const bloque = existingBlocks.find(b => b._id === bloqueId);
                if (!bloque) return;
                setSelectedBlock({
                  _id: bloque._id,
                  departamento: bloque.departamento,
                  nombreCliente: bloque.nombreCliente,
                  reportesCount: bloque.reportes?.length || 0,
                });
                resetFormEquipo();
              }}>
                <SelectTrigger className="h-10 text-sm">
                  <SelectValue placeholder={isLoadingBlocks ? "Cargando..." : "Seleccione un bloque"} />
                </SelectTrigger>
                <SelectContent>
                  {existingBlocks.slice(0, 10).map((bloque) => (
                    <SelectItem key={bloque._id} value={bloque._id}>
                      <span className="font-medium">{bloque.nombreCliente}</span>
                      <span className="text-xs text-slate-500 ml-2">({bloque.departamento})</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="relative my-2 sm:my-3">
              <div className="absolute inset-0 flex items-center"><span className="w-full border-t border-slate-200" /></div>
              <div className="relative flex justify-center text-xs uppercase"><span className="bg-white px-2 text-slate-500 font-medium">O crear nuevo</span></div>
            </div>

            {/* Formulario Crear Nuevo Bloque */}
            <form onSubmit={handleCreateNewBlock} className="space-y-3.5 sm:space-y-4">
              <div className="space-y-1.5 sm:space-y-2">
                <p className="text-xs text-slate-500">Solo se permiten letras y números.</p>
                <Label htmlFor="departamento" className="text-xs sm:text-sm font-medium">Lugar / Departamento</Label>
                <div className="relative">
                  <MapPin className="absolute left-2.5 top-3 h-4 w-4 text-slate-400" />
                  <Input id="departamento" className="pl-8 h-10 text-sm" placeholder="Ej: Lima" required />
                </div>
              </div>
              <div className="space-y-1.5 sm:space-y-2">
                <Label htmlFor="nombreCliente" className="text-xs sm:text-sm font-medium">Cliente / Clínica</Label>
                <div className="relative">
                  <User className="absolute left-2.5 top-3 h-4 w-4 text-slate-400" />
                  <Input id="nombreCliente" className="pl-8 h-10 text-sm" placeholder="Ej: Clínica San Pablo" required />
                </div>
              </div>
              <Button type="submit" className="w-full h-10 text-sm font-medium" disabled={loading}>
                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Crear y Continuar
              </Button>
            </form>

            {success && (
              <Alert className="border-green-500 bg-green-50 text-green-900 py-2.5 px-3">
                <CheckCircle2 className="h-4 w-4 !text-green-600 shrink-0" />
                <AlertTitle className="text-xs sm:text-sm font-semibold">¡Éxito!</AlertTitle>
                <AlertDescription className="text-xs">{success}</AlertDescription>
              </Alert>
            )}

            {error && (
              <Alert variant="destructive" className="py-2.5 px-3">
                <AlertCircle className="h-4 w-4" />
                <AlertTitle className="text-xs sm:text-sm">Error</AlertTitle>
                <AlertDescription className="text-xs">{error}</AlertDescription>
              </Alert>
            )}

          </CardContent>
        </Card>
      </div>
    );
  }

  // ===================================================================
  // VISTA 2: GESTIÓN DE EQUIPO (CON LA UI Y LÓGICA DE EDITAREQUIPOS)
  // ===================================================================
  return (
    <div className="w-full flex justify-center py-1 sm:py-4">
      <Card className="w-full max-w-2xl shadow-sm sm:shadow-lg border-slate-200">

        {/* Cabecera del Bloque */}
        <CardHeader className="bg-stone-50/70 border-b px-3.5 py-3 sm:px-6 sm:py-4">
          <div className="flex justify-between items-center gap-3">
            <div className="min-w-0 flex-1 text-left">
              <CardDescription className="text-xs text-slate-500 font-medium">Trabajando en:</CardDescription>
              <CardTitle className="text-base sm:text-xl text-slate-800 truncate leading-snug mt-0.5">{selectedBlock.nombreCliente}</CardTitle>
              <p className="text-xs sm:text-sm text-slate-500 flex items-center mt-0.5">
                <MapPin className="w-3.5 h-3.5 mr-1 shrink-0 text-slate-400" />
                <span className="truncate">{selectedBlock.departamento}</span>
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button variant="outline" size="sm" onClick={changeBlock} className="text-xs h-7 sm:h-8 px-2.5 sm:px-3 whitespace-nowrap">
                Cambiar Bloque
              </Button>
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label="Opciones del bloque"
                    className="h-7 w-7 sm:h-8 sm:w-8 shrink-0"
                  >
                    <MoreVertical className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  className="w-52"
                  onCloseAutoFocus={(e) => e.preventDefault()}
                >
                  <DropdownMenuItem
                    onSelect={() => {
                      setTimeout(() => openEditBlockModal(), 0);
                    }}
                    className="cursor-pointer"
                  >
                    <Pencil className="mr-2 h-4 w-4" />
                    Editar lugar y cliente
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      setTimeout(() => setIsDeleteBlockOpen(true), 0);
                    }}
                    className="cursor-pointer text-red-600 focus:text-red-600 focus:bg-red-50"
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    Eliminar bloque
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </CardHeader>

        <CardContent className="px-3 py-3.5 sm:px-6 sm:py-6">
          <form onSubmit={handleSubmit} className="space-y-3.5 sm:space-y-5">

            {/* Código de Equipo con botón de búsqueda integrado */}
            <div className="space-y-1.5 sm:space-y-2">
              <Label htmlFor="codigoEquipo" className="text-xs sm:text-sm font-medium">Código de Equipo</Label>
              <div className="flex gap-2">
                <div className="flex flex-1 min-w-0">
                  <Input
                    id="codigoEquipo"
                    value={codigoEquipo}
                    onChange={handleCodigoEquipoChange}
                    onBlur={handleCodigoBlur}
                    placeholder="Ej: 2121"
                    disabled={loading}
                    className="text-sm h-9 sm:h-10 rounded-r-none border-r-0 focus-visible:z-10"
                    required
                  />
                  <span
                    aria-hidden="true"
                    className="inline-flex items-center px-3 h-9 sm:h-10 rounded-r-md border border-input bg-slate-100 text-slate-600 text-sm font-medium select-none shrink-0"
                  >
                    -{anioActual}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleBuscarClick}
                  disabled={loading || isSearching || !codigoEquipo.trim()}
                  className="whitespace-nowrap h-9 sm:h-10 px-3 sm:px-4 text-xs sm:text-sm"
                >
                  {isSearching ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Search className="mr-1.5 h-3.5 w-3.5" />}
                  Buscar
                </Button>
              </div>

              {/* Indicador de estado del equipo */}
              {isUpdateMode ? (
                <Alert className="bg-green-50 border-green-200 py-2 px-2.5 sm:px-3">
                  <CheckCircle2 className="h-4 w-4 text-green-600 shrink-0" />
                  <div className="ml-2">
                    <AlertTitle className="text-green-800 text-xs sm:text-sm font-semibold">Equipo existente encontrado</AlertTitle>
                    <AlertDescription className="text-green-700 text-xs">
                      Modo edición activado. Puedes modificar los datos, observaciones, fotos o eliminar el reporte.
                    </AlertDescription>
                  </div>
                </Alert>
              ) : (
                codigoEquipo.trim() && !isSearching && (
                  <Alert className="bg-blue-50 border-blue-200 py-2 px-2.5 sm:px-3">
                    <AlertCircle className="h-4 w-4 text-blue-600 shrink-0" />
                    <div className="ml-2">
                      <AlertTitle className="text-blue-800 text-xs sm:text-sm font-semibold">Nuevo equipo</AlertTitle>
                      <AlertDescription className="text-blue-700 text-xs">
                        El código no existe en la base de datos. Se registrará un nuevo reporte bajo este bloque.
                      </AlertDescription>
                    </div>
                  </Alert>
                )
              )}
            </div>

            {/* Metrólogo (completamente editable con permisos completos) */}
            <div className="space-y-1.5 sm:space-y-2">
              <Label htmlFor="metrologo" className="text-xs sm:text-sm font-medium">Metrólogo</Label>
              <Input
                id="metrologo"
                value={metrologo}
                onChange={(e) => setMetrologo(e.target.value)}
                required
                placeholder={user?.name || "Nombre del metrólogo"}
                disabled={loading}
                className="text-sm h-9 sm:h-10"
              />
            </div>

            {/* Observaciones (completamente editable) */}
            <div className="space-y-1.5 sm:space-y-2">
              <Label htmlFor="observaciones" className="text-xs sm:text-sm font-medium">Observaciones</Label>
              <div className="flex gap-2 items-stretch">
                <Textarea
                  id="observaciones"
                  value={observaciones}
                  onChange={(e) => setObservaciones(e.target.value)}
                  placeholder="Ingrese observaciones del equipo, estado, condiciones, etc."
                  rows={3}
                  disabled={loading}
                  className="text-sm resize-none flex-1"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setObservaciones('')}
                  disabled={loading || !observaciones}
                  className="h-auto px-2.5 sm:px-3 text-xs text-slate-600 hover:text-red-600 hover:border-red-200 shrink-0 flex flex-col justify-center items-center gap-1"
                  title="Limpiar observaciones"
                  aria-label="Limpiar observaciones"
                >
                  <Eraser className="h-4 w-4" />
                  <span className="text-[11px] sm:text-xs">Limpiar</span>
                </Button>
              </div>
            </div>

            <Separator />

            {/* Fotografías Actuales (sólo visible si está en modo edición y tiene fotos) */}
            {isUpdateMode && imagenesActuales.length > 0 && (
              <div className="space-y-2 sm:space-y-3">
                <div className="flex justify-between items-center">
                  <Label className="text-xs sm:text-sm font-medium">Fotografías Actuales ({imagenesActuales.length})</Label>
                  {imagenesAEliminar.length > 0 && (
                    <span className="text-xs text-red-600 font-semibold">
                      {imagenesAEliminar.length} marcada{imagenesAEliminar.length !== 1 ? 's' : ''} para eliminar
                    </span>
                  )}
                </div>
                <p className="text-xs text-gray-500">Haz clic en una imagen para marcarla para eliminar</p>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 sm:gap-2">
                  {imagenesActuales.map((imagen) => (
                    <div
                      key={imagen.public_id}
                      onClick={() => toggleEliminarImagenActual(imagen.public_id)}
                      className={`relative group aspect-square rounded-md overflow-hidden border-2 cursor-pointer transition-all ${
                        imagenesAEliminar.includes(imagen.public_id)
                          ? 'border-red-500 opacity-60 bg-red-50 ring-2 ring-red-400'
                          : 'border-gray-200 hover:border-red-400'
                      }`}
                    >
                      <img
                        src={imagen.url}
                        alt="Equipo"
                        className="w-full h-full object-cover"
                      />
                      {imagenesAEliminar.includes(imagen.public_id) && (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/50">
                          <X className="w-5 h-5 sm:w-6 sm:h-6 text-red-500" />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Botones de Agregar Fotos (Cámara nativa y Galería) */}
            <div className="space-y-2 sm:space-y-3">
              <Label className="text-xs sm:text-sm font-medium">{isUpdateMode ? 'Agregar más Fotografías' : 'Fotografías del Equipo'}</Label>
              <div className="grid grid-cols-2 gap-2 sm:gap-3">
                <Button
                  type="button"
                  variant="outline"
                  className="h-auto py-2.5 sm:py-3.5 flex flex-col gap-1 sm:gap-1.5 border-dashed border-2 hover:border-solid hover:bg-blue-50 hover:text-blue-600 hover:border-blue-500 transition-all text-xs sm:text-sm"
                  onClick={() => document.getElementById('input-camera-form')?.click()}
                  disabled={loading}
                >
                  <Camera className="h-5 w-5 sm:h-6 sm:w-6 text-slate-600" />
                  <span>Tomar Foto</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  className="h-auto py-2.5 sm:py-3.5 flex flex-col gap-1 sm:gap-1.5 border-dashed border-2 hover:border-solid hover:bg-blue-50 hover:text-blue-600 hover:border-blue-500 transition-all text-xs sm:text-sm"
                  onClick={() => document.getElementById('input-gallery-form')?.click()}
                  disabled={loading}
                >
                  <ImageIcon className="h-5 w-5 sm:h-6 sm:w-6 text-slate-600" />
                  <span>Galería</span>
                </Button>

                {/* Inputs Ocultos */}
                <input
                  id="input-camera-form"
                  type="file"
                  className="hidden"
                  accept="image/*"
                  multiple
                  capture="environment"
                  onChange={handleFileChange}
                  disabled={loading}
                />
                <input
                  id="input-gallery-form"
                  type="file"
                  className="hidden"
                  accept="image/*"
                  multiple
                  onChange={handleFileChange}
                  disabled={loading}
                />
              </div>
            </div>

            {/* Previsualización de nuevas imágenes */}
            {imagenesPreview.length > 0 && (
              <div className="space-y-1.5 sm:space-y-2">
                <p className="text-xs sm:text-sm font-semibold text-gray-700">
                  Nuevas imágenes a agregar ({imagenesPreview.length})
                </p>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 sm:gap-2">
                  {imagenesPreview.map((preview, index) => (
                    <div key={preview} className="relative group aspect-square rounded-md overflow-hidden border shadow-sm">
                      <img src={preview} alt="Preview" className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => removeNewImage(index)}
                        className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-1 hover:bg-red-600 transition-colors"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <Separator />

            {/* Fila de Botón Guardar y Menú de Acciones */}
            <div className="flex items-center gap-2 pt-1">
              <Button
                type="submit"
                className="flex-1 h-10 sm:h-11 text-sm font-medium"
                disabled={loading || (!isUpdateMode && (!imagenes || imagenes.length === 0))}
              >
                {loading ? (
                  <Loader2 className="mr-2 h-4 w-4 sm:h-5 sm:w-5 animate-spin" />
                ) : (
                  <UploadCloud className="mr-2 h-4 w-4 sm:h-5 sm:w-5" />
                )}
                {loading
                  ? 'Guardando...'
                  : isUpdateMode
                    ? (imagenesPreview.length > 0 ? 'Guardar Cambios e Imágenes' : 'Guardar Cambios')
                    : 'Guardar Reporte'
                }
              </Button>

              {/* Menú de acciones del reporte (sólo visible en modo edición) */}
              {isUpdateMode && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-10 sm:h-11 px-2.5 sm:px-3 text-slate-600 hover:text-slate-900 shrink-0"
                      disabled={loading}
                      aria-label="Abrir acciones del reporte"
                      title="Más opciones"
                    >
                      <MoreVertical className="h-5 w-5" />
                    </Button>
                  </DropdownMenuTrigger>

                  <DropdownMenuContent align="end">
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <DropdownMenuItem
                          className="text-red-600 focus:text-red-600"
                          disabled={loading}
                          onSelect={(event) => event.preventDefault()}
                        >
                          <Trash2 className="mr-2 h-4 w-4" />
                          Eliminar reporte
                        </DropdownMenuItem>
                      </AlertDialogTrigger>

                      <AlertDialogContent className="w-[92vw] max-w-md p-4 sm:p-6 rounded-lg sm:rounded-xl">
                        <AlertDialogHeader>
                          <AlertDialogTitle className="text-base sm:text-lg">
                            ¿Eliminar este reporte?
                          </AlertDialogTitle>

                          <AlertDialogDescription className="text-xs sm:text-sm">
                            Esta acción eliminará el reporte seleccionado.
                            Esta operación podría no ser reversible.
                            ¿Estás seguro de que deseas continuar?
                          </AlertDialogDescription>
                        </AlertDialogHeader>

                        <AlertDialogFooter className="flex-col sm:flex-row gap-2 sm:gap-0 mt-3 sm:mt-4">
                          <AlertDialogCancel disabled={loading} className="w-full sm:w-auto text-xs sm:text-sm">
                            Cancelar
                          </AlertDialogCancel>

                          <AlertDialogAction
                            className="w-full sm:w-auto bg-red-600 hover:bg-red-700 text-xs sm:text-sm"
                            disabled={loading}
                            onClick={(event) => {
                              event.preventDefault();
                              handleEliminarReporte();
                            }}
                          >
                            {loading ? "Eliminando..." : "Sí, eliminar reporte"}
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>

          </form>
        </CardContent>

        {/* Footer con Alertas de Éxito / Error */}
        {(success || error) && (
          <CardFooter className="flex flex-col gap-2 bg-slate-50 border-t px-3 py-3 sm:px-6 sm:py-4 rounded-b-lg">
            {success && (
              <Alert className="border-green-500 bg-green-50 text-green-900 py-2.5 px-3">
                <CheckCircle2 className="h-4 w-4 !text-green-600 shrink-0" />
                <div className="ml-2 flex-1">
                  <AlertTitle className="text-xs sm:text-sm font-semibold">¡Éxito!</AlertTitle>
                  <AlertDescription className="text-xs">{success}</AlertDescription>
                </div>
                <button onClick={() => setSuccess(null)} className="ml-auto text-green-700 hover:text-green-900">
                  <X className="h-4 w-4" />
                </button>
              </Alert>
            )}
            {error && (
              <Alert variant="destructive" className="py-2.5 px-3">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <div className="ml-2 flex-1">
                  <AlertTitle className="text-xs sm:text-sm font-semibold">Error</AlertTitle>
                  <AlertDescription className="text-xs">{error}</AlertDescription>
                </div>
                <button onClick={() => setError(null)} className="ml-auto">
                  <X className="h-4 w-4" />
                </button>
              </Alert>
            )}
          </CardFooter>
        )}
      </Card>

      {/* Modal: Editar lugar y cliente del bloque */}
      <AlertDialog
        open={isEditBlockOpen}
        onOpenChange={(open) => {
          if (!isUpdatingBlock) setIsEditBlockOpen(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Editar bloque</AlertDialogTitle>
            <AlertDialogDescription>
              Corrige el lugar/departamento y el nombre del cliente. Los reportes existentes se conservarán.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <form onSubmit={handleUpdateBlock} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="editDepartamento" className="text-sm font-medium">Lugar / Departamento</Label>
              <div className="relative">
                <MapPin className="absolute left-2.5 top-3 h-4 w-4 text-slate-400" />
                <Input
                  id="editDepartamento"
                  value={editDepartamento}
                  onChange={(e) => setEditDepartamento(e.target.value)}
                  disabled={isUpdatingBlock}
                  className="pl-8"
                  placeholder="Ej: Lima"
                  required
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="editNombreCliente" className="text-sm font-medium">Cliente / Clínica</Label>
              <div className="relative">
                <User className="absolute left-2.5 top-3 h-4 w-4 text-slate-400" />
                <Input
                  id="editNombreCliente"
                  value={editNombreCliente}
                  onChange={(e) => setEditNombreCliente(e.target.value)}
                  disabled={isUpdatingBlock}
                  className="pl-8"
                  placeholder="Ej: Clínica San Pablo"
                  required
                />
              </div>
            </div>

            {editBlockError && (
              <Alert variant="destructive" className="py-2.5 px-3">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription className="text-xs">{editBlockError}</AlertDescription>
              </Alert>
            )}

            <AlertDialogFooter>
              <AlertDialogCancel type="button" disabled={isUpdatingBlock}>
                Cancelar
              </AlertDialogCancel>
              <Button type="submit" disabled={isUpdatingBlock}>
                {isUpdatingBlock && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Guardar cambios
              </Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>

      {/* Modal: Confirmar eliminación del bloque */}
      <AlertDialog
        open={isDeleteBlockOpen}
        onOpenChange={(open) => {
          if (!isDeletingBlock) setIsDeleteBlockOpen(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar bloque?</AlertDialogTitle>
            <AlertDialogDescription>
              Estás a punto de eliminar el bloque <strong>{selectedBlock.nombreCliente}</strong> ({selectedBlock.departamento}).{' '}
              {(existingBlocks.find(b => b._id === selectedBlock._id)?.reportes?.length ?? selectedBlock.reportesCount ?? 0) > 0
                ? `Este bloque tiene ${existingBlocks.find(b => b._id === selectedBlock._id)?.reportes?.length ?? selectedBlock.reportesCount ?? 0} reporte(s) que también se eliminarán junto con sus imágenes de forma permanente.`
                : 'Esta acción no se puede deshacer.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeletingBlock}>
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteBlock}
              disabled={isDeletingBlock}
              className="bg-red-600 hover:bg-red-700 focus:ring-red-600"
            >
              {isDeletingBlock && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Eliminar bloque
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
